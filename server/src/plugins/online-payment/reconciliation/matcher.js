/**
 * Proposals of the bank reconciliation (specs/accounting/qonto-bank-reconciliation.md rules 11–17, 29–32).
 *
 * Pure: credits × open receipts × the operator's discards → for each credit, the best proposal and its
 * alternatives. A proposal is never a decision (rule 11). No platform puts the booking number in its
 * transfer (§1), so the matching is by platform, amount and date; every figure of the fiche stays the
 * core ledger's.
 */

const { euros } = require('./receiptStates');
const { settlementReferenceOf, normalizeReference, isMollieCredit } = require('./mollieSettlements');
const { addDays, RESERVE_EARLY_DAYS } = require('./molliePaymentSplits');

const CONFIDENCE_RANK = { sur: 3, probable: 2, verifier: 1 };
const MAX_SUBSET = 6;
// specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 9 — one Mollie settlement may group many payments.
const MAX_MOLLIE_TRANCHES = 8;
const MAX_CANDIDATES = 22;
const MAX_NODES = 250000;
const MAX_EARLY_DAYS = 400;
const GROUP_RUN_DAYS = 14;
const GROUP_EARLY_DAYS = 3;
const SPLIT_WINDOW_DAYS = 30;
const MAX_SPLIT_CREDITS = 3;
const ESTIMATE_TOLERANCE = 0.01;
// Platforms that pay at booking time, months before the stay (v1 rule 14).
const PAYS_AT_BOOKING = Object.freeze(['Abracadaroom', 'Lodgify', 'Stripe']);
const MS_DAY = 24 * 60 * 60 * 1000;

const DEFAULT_PATTERNS = Object.freeze({
  Booking: ['booking.com'],
  Airbnb: ['airbnb'],
  GitesDeFrance: ['gites de france', 'gites de fr'],
  Greengo: ['greengo'],
  Abracadaroom: ['mangopay+domainesolio'],
  Abritel: ['abritel'],
  Lodgify: ['ref=stripe'],
});
const DEFAULT_BATCH_PLATFORMS = Object.freeze(['Lodgify']);

const normalize = (s) => String(s == null ? '' : s)
  .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9.=+]+/g, ' ').trim();
const { day } = require('./dates');
const { onlineBatchDayOf } = require('./qontoAcquiring');
const { allocateFifo } = require('./allocation');
const { parseReference } = require('../../sdk').coreModule('quoteTransferMatching');

// A platform is the same whatever its stored spelling (`Airbnb` / `AirBnb`, `GitesDeFrance` /
// `Gitesdefrance`): patterns, batch list and receipts are compared by slug, never by exact name.
const platformSlug = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
// A platform pays after the stay: a credit more than 3 days before the expected date is another stay's
// money, unless the platform pays at booking time (v1 rule 14; review 2026-10-28).
const paysAtBooking = (platform) => PAYS_AT_BOOKING.some((p) => platformSlug(p) === platformSlug(platform));

/**
 * Is a credit of that day possible for this receipt? The expected date is a due date (checkout + the platform's delay),
 * not a payout date, so the early side is bounded on the STAY: a platform that pays after the stay pays nothing before
 * check-in. A platform paying at booking time keeps its long early window. Up to 30 days after the expected date.
 */
function inPayoutWindow(receipt, platform, settled) {
  if (!settled) return true;
  const anchor = receipt.expectedDate || receipt.dueDate;
  const delta = anchor ? daysBetween(anchor, settled) : 0;
  if (delta > 30) return false;
  if (paysAtBooking(platform)) return delta >= -MAX_EARLY_DAYS;
  const checkIn = day(receipt.reservation && receipt.reservation.startDate);
  return checkIn ? settled >= checkIn : delta >= -GROUP_EARLY_DAYS;
}

/** « sûr » only for a credit in the stay's own payout window: from checkout to 14 days after the expected date. */
function inSureWindow(receipt, settled) {
  if (!settled) return true;
  const checkOut = day(receipt.reservation && receipt.reservation.endDate);
  const anchor = receipt.expectedDate || receipt.dueDate;
  if (checkOut && settled < checkOut) return false;
  return !anchor || daysBetween(anchor, settled) <= 14;
}
const dayNumber = (iso) => (iso ? Math.floor(Date.parse(`${iso}T00:00:00Z`) / MS_DAY) : null);
const daysBetween = (a, b) => (day(a) && day(b) ? dayNumber(day(b)) - dayNumber(day(a)) : null);

const textOf = (tx) => normalize([tx.counterpartyName, tx.label, tx.reference, tx.note].join(' '));
// A payment-link payout is net of the acquirer's rounding; every other channel must match to the cent.
const toleranceOf = (r) => (r.channel === 'link' ? 1 : 0);
const keyOf = (r) => `${r.reservationId}|${r.ledgerKey}`;

/** `a+b` = both substrings; `ref=x` = the reference, normalised, equals x. */
function patternMatches(pattern, tx) {
  const text = textOf(tx);
  return String(pattern).split('+').every((part) => {
    const p = part.trim().toLowerCase();
    if (p.startsWith('ref=')) return normalize(tx.reference) === normalize(p.slice(4));
    return text.includes(normalize(p));
  });
}

function classify(tx, settings) {
  // specs/accounting/qonto-online-payouts.md rule 6 — Qonto's own online batch: never a platform, never Mollie, never the terminal's batch.
  const onlineDay = onlineBatchDayOf(tx);
  if (onlineDay) return { kind: 'onlineBatch', date: onlineDay };
  // A platform pays by transfer: a card operation named like it is a refund or a purchase, never a payout.
  const cardOperation = /^(card|carte)$/i.test(String(tx.operationType || ''));
  const patterns = settings.patterns || DEFAULT_PATTERNS;
  // Rule 9 of specs/payments/mollie-rolling-reserve-and-incoming-payments.md — a platform that pays through Mollie (Mollie Connect)
  // stays a platform: its patterns are read first, Mollie is the fallback by name.
  if (!cardOperation) {
    for (const [platform, list] of Object.entries(patterns)) {
      if ((list || []).some((p) => patternMatches(p, tx))) {
        // A cancellation compensation (« … ANNUL ») is not a stay's payout (spec §8).
        return /\bannul/.test(normalize(tx.reference)) ? { kind: 'other' } : { kind: 'platform', platform };
      }
    }
  }
  // Mollie is known by its name, whatever the operation type (its credits are « Transférer », never a card operation). A
  // `card_acquirer_payout` is the payout of Qonto's own card terminal, not Mollie: the same test as `isMollieCredit`
  // (reconciliation-link-any-fiche rule 17), so a credit is never proposed on a Mollie tranche it may not be linked to.
  if (isMollieCredit(tx)) return { kind: 'mollie' };
  if (cardOperation) return { kind: 'other' };
  const m = /paiements?-en-personne-(\d{2})-(\d{2})-(\d{4})/i.exec(String(tx.reference || ''));
  if (m) return { kind: 'cardBatch', date: `${m[3]}-${m[2]}-${m[1]}` };
  return { kind: 'other' };
}

/** The smallest combination (≤ MAX_SUBSET) of items whose sum is within `tolerance` of `target`. */
function smallestSubset(items, target, tolerance, maxSize = MAX_SUBSET) {
  const list = [...items].sort((a, b) => b.cents - a.cents).slice(0, MAX_CANDIDATES);
  let nodes = 0;
  let best = null;
  const walk = (start, chosen, sum) => {
    if (best && chosen.length >= best.length) return;
    if (chosen.length > 0 && Math.abs(sum - target) <= tolerance(chosen)) { best = chosen; return; }
    if (chosen.length >= maxSize || nodes > MAX_NODES) return;
    for (let i = start; i < list.length; i += 1) {
      nodes += 1;
      if (sum + list[i].cents > target + tolerance([...chosen, list[i]])) continue;
      walk(i + 1, [...chosen, list[i]], sum + list[i].cents);
    }
  };
  walk(0, [], 0);
  return best;
}

/** Whether exactly ONE combination of `amounts` (all > 0), of any size, makes `target`; a search too long to finish answers false. */
function hasOnlyOneSubset(amounts, target) {
  let nodes = 0;
  let count = 0;
  const walk = (start, sum) => {
    for (let i = start; i < amounts.length && count < 2 && nodes <= MAX_NODES; i += 1) {
      nodes += 1;
      const next = sum + amounts[i];
      if (next === target) count += 1;
      else if (next < target) walk(i + 1, next);
    }
  };
  walk(0, 0);
  return count === 1 && nodes <= MAX_NODES;
}

const proposal = (tx, items, confidence, source, reason, extra = {}) => ({
  id: `${tx.id}:${items.map((i) => keyOf(i.receipt)).join(',')}`,
  transactionId: tx.id, confidence, source, reason,
  allocations: items.map((i) => ({ reservationId: i.receipt.reservationId, ledgerKey: i.receipt.ledgerKey, amountCents: i.allocCents })),
  ...extra,
});

/**
 * Rules 17–18 of specs/accounting/reconciliation-assisted-matching.md — a grouped payout that includes payouts the
 * fiches do not carry yet, counted at gross minus the platform's commission. One payout run: every row's
 * expected date within 14 days of the others, and within the platform's window of the credit.
 * One estimated row → « probable », its share is what the exact rows leave. Two or more → « à vérifier »,
 * the shares are typed by the operator (`needsShares`).
 */
function estimatedGroup(tx, platform, rows, settings) {
  const settled = day(tx.settledAt);
  const rate = (Number((settings.commissionRates || {})[platform]) || 0) / 100;
  const items = rows.map((r) => {
    const at = day(r.expectedDate || r.dueDate);
    return {
      receipt: r, at, estimated: !r.payoutRecorded,
      cents: r.payoutRecorded ? r.openCents : Math.round(r.grossCents * (1 - rate)),
    };
  }).filter((i) => {
    if (!i.at || !(i.cents > 0)) return false;
    return inPayoutWindow(i.receipt, platform, settled) && (settled ? daysBetween(i.at, settled) <= 30 : true);
  });
  if (!items.some((i) => i.estimated)) return null;
  // A single estimated stay that fits the credit explains it alone (v1 rule 32): never combine around it.
  if (items.some((i) => i.estimated && Math.abs(i.cents - tx.remainingCents) <= Math.round(i.cents * ESTIMATE_TOLERANCE))) return null;
  const tolerance = (chosen) => chosen.reduce((s, c) => s + (c.estimated ? Math.round(c.cents * ESTIMATE_TOLERANCE) : 0), 0);

  let best = null;
  [...new Set(items.map((i) => i.at))].forEach((from) => {
    const run = items.filter((i) => daysBetween(from, i.at) >= 0 && daysBetween(from, i.at) <= GROUP_RUN_DAYS);
    const found = smallestSubset(run, tx.remainingCents, tolerance);
    if (!found || found.length < 2 || !found.some((f) => f.estimated)) return;
    const dates = found.map((f) => f.at).sort();
    const span = daysBetween(dates[0], dates[dates.length - 1]);
    if (!best || found.length < best.found.length || (found.length === best.found.length && span < best.span)) best = { found, span };
  });
  if (!best) return null;

  const { found } = best;
  const estimatedRows = found.filter((f) => f.estimated);
  const exactSum = found.filter((f) => !f.estimated).reduce((s, f) => s + f.cents, 0);
  if (estimatedRows.length === 1) {
    return proposal(tx, found.map((f) => ({ receipt: f.receipt, allocCents: f.estimated ? tx.remainingCents - exactSum : f.cents })), 'verifier', 'platform-group',
      `Versement groupé de ${found.length} séjours ${platform}`, { groupSize: found.length, unrecordedPayout: true });
  }
  return proposal(tx, found.map((f) => ({ receipt: f.receipt, allocCents: f.cents })), 'verifier', 'platform-group',
    `Versement groupé de ${found.length} séjours · montants estimés`, { groupSize: found.length, needsShares: true, unrecordedPayout: true });
}

/** Rules 13, 14, 32 — a recognised platform payout. */
function platformProposals(tx, platform, receipts, settings) {
  const settled = day(tx.settledAt);
  const mine = receipts.filter((r) => String(r.channel || '').startsWith('platform:')
    && platformSlug(String(r.channel).slice('platform:'.length)) === platformSlug(platform) && r.openCents > 0);
  // A fiche is often typed after the money moved, so its creation date says nothing: the window is
  // anchored on the expected date alone (Abracadaroom pays at booking time, months before the stay).
  const candidates = mine.filter((r) => inPayoutWindow(r, platform, settled));
  const out = [];
  const recorded = candidates.filter((r) => r.payoutRecorded);
  const batch = (settings.batchPlatforms || DEFAULT_BATCH_PLATFORMS).some((b) => platformSlug(b) === platformSlug(platform));

  if (batch) {
    const recent = mine.filter((r) => {
      const at = r.paidDate || r.expectedDate;
      const d = settled && at ? daysBetween(at, settled) : 0;
      // Lodgify's payouts (Stripe) follow the payment, not the stay: an unpaid receipt only has its due date to go by.
      return d >= (r.paid ? -3 : -MAX_EARLY_DAYS) && d <= 10;
    });
    const fee = (Number(settings.cardFeePercent) || 0) / 100;
    const items = recent.map((r) => ({ receipt: r, cents: r.payoutRecorded ? r.openCents : Math.round(r.openCents * (1 - fee)), estimated: !r.payoutRecorded }));
    const found = smallestSubset(items, tx.remainingCents, (chosen) => (chosen.some((c) => c.estimated)
      ? Math.round(tx.remainingCents * 0.01) : chosen.length));
    if (found) {
      const single = found.length === 1 && !found[0].estimated;
      out.push(proposal(tx, found.map((f) => ({ receipt: f.receipt, allocCents: f.cents })), single ? 'sur' : 'probable', 'platform-batch',
        found.length === 1 ? `Lot de ${platform} : un seul paiement correspond` : `Lot de ${platform} : ${found.length} paiements de la semaine`));
    }
    return out;
  }

  const exact = recorded.filter((r) => Math.abs(r.openCents - tx.remainingCents) <= toleranceOf(r));
  // An exact group of OTHER stays explains the credit just as well: the single match is no longer certain.
  const rival = exact.length === 1
    ? smallestSubset(recorded.filter((r) => !exact.includes(r)).map((r) => ({ receipt: r, cents: r.openCents })), tx.remainingCents, () => 0) : null;
  const rivalGroup = Boolean(rival && rival.length > 1);
  exact.forEach((r) => {
    const sure = exact.length === 1 && !rivalGroup && inSureWindow(r, settled);
    let reason = `Plusieurs séjours ${platform} au même montant`;
    if (exact.length === 1) reason = `Seul versement ${platform} de ce montant`;
    if (exact.length === 1 && rivalGroup) reason = `Montant d'un séjour ou d'un versement groupé de ${rival.length} séjours ${platform}`;
    else if (exact.length === 1 && !sure) reason = `Seul versement ${platform} de ce montant, hors du délai habituel`;
    out.push(proposal(tx, [{ receipt: r, allocCents: tx.remainingCents }], sure ? 'sur' : 'verifier', 'platform', reason));
  });
  if (exact.length === 0) {
    const subset = smallestSubset(recorded.map((r) => ({ receipt: r, cents: r.openCents })), tx.remainingCents, () => 0);
    if (subset && subset.length > 1) {
      out.push(proposal(tx, subset.map((s) => ({ receipt: s.receipt, allocCents: s.cents })), 'probable', 'platform',
        `Versement groupé de ${subset.length} séjours ${platform}`));
    }
  }
  if (exact.length === 0 && out.length === 0) {
    const grouped = estimatedGroup(tx, platform, mine, settings);
    if (grouped) out.push(grouped);
  }
  // Rule 32 — a payout the fiche does not carry yet is still a candidate, behind the recorded ones.
  const rate = (Number((settings.commissionRates || {})[platform]) || 0) / 100;
  candidates.filter((r) => !r.payoutRecorded).forEach((r) => {
    const guesses = [r.grossCents, Math.round(r.grossCents * (1 - rate))];
    if (guesses.some((g) => g > 0 && Math.abs(g - tx.remainingCents) <= Math.round(g * 0.01))) {
      out.push(proposal(tx, [{ receipt: r, allocCents: tx.remainingCents }], 'verifier', 'platform-unrecorded',
        'Versement non saisi sur la fiche', { unrecordedPayout: true }));
    }
  });
  return out;
}

// Rule 5 — a payment's fees come off its immediate share; a release (the reserve) bears none (resolved 2026-11-16, tolerance 0).
const feeEstimate = (receipts) => [...new Map(receipts.filter((r) => r.mollie.tranche === 'immediat').map((r) => [r.mollie.splitId, r.feeCents || 0])).values()].reduce((s, c) => s + c, 0);

/**
 * Can a credit of that day be this tranche, when only its amount says so? Never before the payment; the immediate share
 * not later than its window (expected date + `lateAfterDays`); a reserve not before its window opens.
 */
function mollieReachable(receipt, settled) {
  if (!settled) return true;
  if (receipt.linkPaidAt && settled < receipt.linkPaidAt) return false;
  if (receipt.mollie.tranche === 'immediat') return !receipt.expectedDate || settled <= addDays(receipt.expectedDate, receipt.mollie.lateAfterDays);
  return !receipt.expectedDate || settled >= addDays(receipt.expectedDate, -RESERVE_EARLY_DAYS);
}

const mollieProposal = (tx, items, confidence, reason, extra = {}) => proposal(tx, items, confidence, 'mollie', reason, extra);

/**
 * Rule 10 — a settlement composed from Mollie's balance transactions names, per payment, the share it paid: the immediate
 * share of a `payment`, the reserve of a release. Each is allocated exactly, so the proposal is « sûr » even grouped,
 * whatever the reserve rate or the fees. Nothing to propose when a tranche is not open or the sum is not the credit.
 */
function compositionProposal(tx, detail, open) {
  const known = detail.payments.filter((p) => p.splitId);
  const unknown = detail.payments.length - known.length;
  const allocations = [];
  for (const p of known) {
    const tranche = p.kind === 'release' ? 'retenue' : 'immediat';
    const receipt = open.find((r) => r.mollie.splitId === p.splitId && r.mollie.tranche === tranche);
    if (!receipt) return null;
    allocations.push({ receipt, allocCents: Math.min(Number(p.amountCents), receipt.openCents) });
  }
  if (allocations.length === 0) return null;
  const sum = allocations.reduce((t, a) => t + a.allocCents, 0);
  if (sum > tx.remainingCents || (unknown === 0 && sum !== tx.remainingCents)) return null;
  const grouped = allocations.length > 1 ? `Versement groupé Mollie ${detail.reference} : ${allocations.length} tranches` : `Versement Mollie ${detail.reference}`;
  if (unknown > 0) {
    return mollieProposal(tx, allocations, 'probable',
      `${grouped} · ${unknown} paiement${unknown > 1 ? 's' : ''} Mollie inconnu${unknown > 1 ? 's' : ''} de GuestFlow`, { unknownPayments: unknown, settlement: detail.reference });
  }
  return mollieProposal(tx, allocations, 'sur', grouped, { settlement: detail.reference, feeCents: 0 });
}

/**
 * Rule 10 — the settlement the credit's reference names decides: the immediate tranches of the payments it paid, plus
 * the reserves it declares released. « sûr » when that explains the credit to the cent, even grouped; a payment GuestFlow
 * does not know turns it into « probable » for the part GuestFlow knows. The fees are the settlement's own costs (rule 5):
 * the estimate is only for a credit without a settlement.
 */
function settlementProposal(tx, detail, open) {
  if (detail.source === 'balance') return compositionProposal(tx, detail, open);
  const splitIds = new Set(detail.payments.filter((p) => p.splitId).map((p) => String(p.splitId)));
  const unknown = detail.payments.filter((p) => !p.splitId).length;
  const immediates = open.filter((r) => r.mollie.tranche === 'immediat' && splitIds.has(r.mollie.splitId));
  // Only the payments list was read: it does not name which payment a release frees, so a reserve is picked by amount and
  // must at least be reachable on the credit's day (the balance composition names it exactly, whatever the date).
  const settled = day(tx.settledAt);
  const retenues = open.filter((r) => r.mollie.tranche === 'retenue' && mollieReachable(r, settled));
  const releasable = retenues.map((r) => ({ receipt: r, cents: r.openCents }));
  const releasedItems = Number(detail.reserveReleasedCents) > 0
    ? (smallestSubset(releasable, Number(detail.reserveReleasedCents), () => 0, MAX_MOLLIE_TRANCHES) || []) : [];
  const released = releasedItems.map((i) => i.receipt);
  // Rule 10 — several reserves can make the released sum: which ones were freed is a guess, never « sûr ».
  const ambiguousRelease = releasedItems.some((item) => smallestSubset(releasable.filter((o) => o !== item), Number(detail.reserveReleasedCents), () => 0, MAX_MOLLIE_TRANCHES));
  const chosen = [...immediates, ...released];
  if (chosen.length === 0) return null;
  const sum = chosen.reduce((t, r) => t + r.openCents, 0);
  const costs = Math.max(0, Number(detail.costsCents) || 0);
  if (sum > tx.remainingCents + costs) return null;
  const gap = sum - tx.remainingCents;
  const grouped = chosen.length > 1 ? `Versement groupé Mollie ${detail.reference} : ${chosen.length} tranches` : `Versement Mollie ${detail.reference}`;
  if (unknown > 0) {
    return mollieProposal(tx, chosen.map((r) => ({ receipt: r, allocCents: r.openCents })), 'probable',
      `${grouped} · ${unknown} paiement${unknown > 1 ? 's' : ''} Mollie inconnu${unknown > 1 ? 's' : ''} de GuestFlow`, { unknownPayments: unknown, settlement: detail.reference });
  }
  if (gap !== 0 && gap !== costs) return null;
  const note = gap > 0 ? ` · frais Mollie : ${euros(gap)}` : '';
  return mollieProposal(tx, chosen.map((r, i) => ({ receipt: r, allocCents: r.openCents - (i === 0 ? Math.max(0, gap) : 0) })), ambiguousRelease ? 'probable' : 'sur',
    `${grouped}${note}${ambiguousRelease ? ' · réserve libérée à confirmer' : ''}`, { settlement: detail.reference, feeCents: Math.max(0, gap) });
}

/**
 * Rule 9 (replaces the acquirer's rule 15 of the Qonto reconciliation) — a Mollie credit is matched against the open
 * tranches of paid links, immediate and reserve alike, by the smallest combination (≤ 8) whose sum is the credit to the
 * cent, or the credit plus the estimated fees of those payments. One tranche → « sûr »; several → « probable »; nothing
 * that fits → no proposal, the credit stays « non rattaché ».
 */
function mollieProposals(tx, receipts, settings) {
  const settled = day(tx.settledAt);
  const everyOpen = receipts.filter((r) => r.channel === 'mollie' && r.openCents > 0);
  if (everyOpen.length === 0) return [];
  const detail = (settings.settlements || new Map()).get(normalizeReference(settlementReferenceOf(tx)));
  if (detail) {
    // Rule 10 — a settlement read from Mollie names what it paid: its composition is exact, whatever the dates.
    const fromSettlement = settlementProposal(tx, detail, everyOpen);
    if (fromSettlement) return [fromSettlement];
  }
  const byAmount = amountProposals(tx, everyOpen.filter((r) => mollieReachable(r, settled)));
  // Rule 10 — Mollie's own account of the credit does not match what GuestFlow expects (an unknown payment, a tranche
  // not open): an amount that happens to fit is a coincidence to look at, never a fact — never « sûr », never automatic.
  return detail ? byAmount.map((p) => ({
    ...p, confidence: p.confidence === 'sur' ? 'probable' : p.confidence,
    reason: `${p.reason} · le règlement Mollie ${detail.reference} ne détaille pas ces tranches : rapprochement par le montant seul`,
  })) : byAmount;
}

/** Rule 9 — the amount alone: the smallest combination of open tranches that makes the credit, to the cent or less its estimated fees. */
function amountProposals(tx, open) {
  if (open.length === 0) return [];
  const items = open.map((r) => ({ receipt: r, cents: r.openCents }));
  const same = open.filter((r) => r.openCents === tx.remainingCents);
  if (same.length === 1) return [mollieProposal(tx, [{ receipt: same[0], allocCents: same[0].openCents }], 'sur', `Versement Mollie : ${same[0].label}`)];
  if (same.length > 1) {
    const [first] = earliestPerAmount(same);
    return [mollieProposal(tx, [{ receipt: first, allocCents: first.openCents }], 'probable', 'Plusieurs paiements Mollie de ce montant : le plus ancien')];
  }
  const exact = smallestSubset(items, tx.remainingCents, () => 0, MAX_MOLLIE_TRANCHES);
  if (exact) return [mollieProposal(tx, exact.map((f) => ({ receipt: f.receipt, allocCents: f.cents })), 'probable', `Versement Mollie groupé : ${exact.length} tranches`)];
  // Rule 5 — Mollie's fees come off the credit: short by at most the estimated fees of the payments it paid.
  const withFees = smallestSubset(items, tx.remainingCents, (chosen) => feeEstimate(chosen.map((c) => c.receipt)), MAX_MOLLIE_TRANCHES);
  if (!withFees) return [];
  const sum = withFees.reduce((t, f) => t + f.cents, 0);
  const gap = sum - tx.remainingCents;
  if (gap < 0 || gap > feeEstimate(withFees.map((f) => f.receipt))) return [];
  return [mollieProposal(tx, withFees.map((f, i) => ({ receipt: f.receipt, allocCents: f.cents - (i === 0 ? gap : 0) })),
    withFees.length === 1 ? 'sur' : 'probable', `Versement Mollie · frais Mollie estimés : ${euros(gap)}`, { feeCents: gap })];
}

/**
 * Rule 31 — the day's on-site card payments, one batch. specs/resources/resource-booking-pricing-and-invoicing.md rule 20: the
 * card sales made outside any stay that day sit in the same credit; they are counted first, so the fiches are matched
 * against what they leave, and the reason says so. They carry no fiche: confirming the batch records which payments it covered (`bank_reconciliation_sale_payments`, rule 30 of outside-booking-fiche-page), nothing else.
 * A credit those sales account for whole is a « probable » proposal with no allocation (the day had no stay card payment, or the stay part is already confirmed).
 */
function cardBatchProposals(tx, date, receipts, standalone = []) {
  const outside = standalone.filter((s) => s.date === date && s.cardCents > 0);
  const outsideCents = outside.reduce((sum, s) => sum + s.cardCents, 0);
  const available = tx.remainingCents - outsideCents;
  const reason = outside.length === 0
    ? 'Paiements par carte sur place du jour'
    : `Paiements par carte sur place du jour, dont ${outside.length} vente${outside.length > 1 ? 's' : ''} hors séjour (${euros(outsideCents)})`;
  // Rule 30 (outside-booking-fiche-page) — the payments the credit counts, so that confirming it can record them.
  const payments = outside.flatMap((s) => s.cardPayments || []);
  const extra = outside.length === 0 ? {} : { standalone: { count: outside.length, cents: outsideCents, ...(payments.length ? { payments } : {}) } };
  const paidThatDay = receipts.filter((r) => r.channel === 'direct' && r.paid && r.paidDate === date && r.openCents > 0 && !r.cheque);
  const total = paidThatDay.reduce((s, r) => s + r.openCents, 0);
  // The day's outside sales account for the whole credit: nothing for a fiche to claim, confirming records the payments only (rule 31).
  if (payments.length > 0 && payments.reduce((sum, x) => sum + x.cents, 0) === tx.remainingCents) return [proposal(tx, [], 'probable', 'card-batch', reason, extra)];
  if (paidThatDay.length === 0 || available <= 0) return [];
  if (total <= available) {
    return [proposal(tx, paidThatDay.map((r) => ({ receipt: r, allocCents: r.openCents })), 'probable', 'card-batch', reason, extra)];
  }
  const found = smallestSubset(paidThatDay.map((r) => ({ receipt: r, cents: r.openCents })), available, () => 0);
  return found ? [proposal(tx, found.map((f) => ({ receipt: f.receipt, allocCents: f.cents })), 'probable', 'card-batch', reason, extra)] : [];
}

const ONLINE_BATCH_LOOKBACK_DAYS = 4;

/**
 * Rules 7-8 of specs/accounting/qonto-online-payouts.md — the « Paiements en ligne » credit of a day carries the open links Qonto acquired,
 * paid from 4 days before it to the day before it, to the cent: one of that amount is « sûr », the oldest of several is « probable »,
 * else the smallest combination: « sûr » when it is the only one that makes the credit, « probable » otherwise.
 */
function onlineBatchProposals(tx, date, receipts) {
  const from = addDays(date, -ONLINE_BATCH_LOOKBACK_DAYS);
  const until = addDays(date, -1);
  const open = receipts.filter((r) => r.acquirer === 'qonto' && r.openCents > 0 && !r.alreadyCovered && r.linkPaidAt >= from && r.linkPaidAt <= until)
    .sort((a, b) => String(b.linkPaidAt).localeCompare(String(a.linkPaidAt)) || a.order - b.order);
  const label = `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  const one = (receipt, confidence) => [proposal(tx, [{ receipt, allocCents: receipt.openCents }], confidence, 'online-batch', `Paiements en ligne du ${label} : ${receipt.label}`)];
  const same = open.filter((r) => r.openCents === tx.remainingCents);
  if (same.length === 1) return one(same[0], 'sur');
  if (same.length > 1) return one([...same].sort((a, b) => String(a.linkPaidAt).localeCompare(String(b.linkPaidAt)) || a.order - b.order)[0], 'probable');
  const found = smallestSubset(open.map((r) => ({ receipt: r, cents: r.openCents })), tx.remainingCents, () => 0);
  if (!found) return [];
  const confidence = hasOnlyOneSubset(open.map((r) => r.openCents), tx.remainingCents) ? 'sur' : 'probable';
  return [proposal(tx, found.map((f) => ({ receipt: f.receipt, allocCents: f.cents })), confidence, 'online-batch', `Paiements en ligne du ${label} : ${found.length} paiements`)];
}

const dueKey = (r) => String(r.dueDate || r.expectedDate || '9999');

/** Rules 9, 16 — among receipts of the same amount, only the earliest due one is a candidate (an installment plan follows its order). */
function earliestPerAmount(list) {
  const first = new Map();
  [...list].sort((a, b) => dueKey(a).localeCompare(dueKey(b)) || (a.order || 0) - (b.order || 0)).forEach((r) => {
    if (!first.has(r.openCents)) first.set(r.openCents, r);
  });
  return [...first.values()];
}

const nameMatches = (lastName, tx) => {
  const tokens = normalize(lastName).split(' ').filter((t) => t.length >= 3);
  return tokens.length > 0 && tokens.every((t) => textOf(tx).includes(t));
};

/** Rule 16 — a guest's own transfer or cheque, and rule 13 — a reservation number in the label. */
function directProposals(tx, receipts) {
  const settled = day(tx.settledAt);
  const text = ` ${textOf(tx)} `;
  const out = [];
  const byReservation = new Map();
  receipts.filter((r) => (r.channel === 'direct' || r.channel === 'link') && r.openCents > 0).forEach((r) => {
    if (!byReservation.has(r.reservationId)) byReservation.set(r.reservationId, []);
    byReservation.get(r.reservationId).push(r);
  });
  byReservation.forEach((list) => {
    const first = list[0];
    const number = normalize(first.reservation.reservationNumber);
    // specs/payments/quote-full-or-installments.md rules 14-15, 21 — the number the guest holds (the devis's, kept after the conversion; the reservation's
    // for a plan made on the fiche) read tolerantly, with the installment its suffix names: `ECHn` points at the n-th row of the plan, `SOLDE` at its last one.
    const held = first.reservation.devisNumber || first.reservation.reservationNumber;
    const reference = held ? parseReference([tx.counterpartyName, tx.label, tx.reference, tx.note], held) : null;
    if ((number.length >= 4 && text.includes(` ${number} `)) || reference) {
      // `SOLDE` on a stay with a plan names its last installment (amended 2026-12-17).
      const named = !reference ? null
        : reference.installment ? list.find((r) => r.ledgerKey === `installment-${reference.installment}`)
          : reference.kind === 'solde' ? list.find((r) => r.installmentCount && r.ledgerKey === `installment-${r.installmentCount}`) : null;
      const match = named || earliestPerAmount(list.filter((r) => Math.abs(r.openCents - tx.remainingCents) <= 1))[0] || list[0];
      out.push(proposal(tx, [{ receipt: match, allocCents: Math.min(match.openCents, tx.remainingCents) }],
        Math.abs(match.openCents - tx.remainingCents) <= 1 ? 'sur' : 'probable', 'identifier', 'Numéro de réservation dans le virement',
        { exact: Math.abs(match.openCents - tx.remainingCents) <= 1 }));
    }
    // specs/reservations/reservation-fiche-declutter.md rule 18 — a cheque's printed number, whole, in the credit's words and its exact amount.
    // Never confirmed alone (autoConfirm): the only cheque credit examined carried the drawer's name and no reference. After the
    // reservation number, which may be confirmed alone and wins at equal confidence.
    list.filter((r) => r.cheque && r.chequeNumber && text.includes(` ${r.chequeNumber} `) && Math.abs(r.openCents - tx.remainingCents) <= 1)
      .forEach((r) => out.push(proposal(tx, [{ receipt: r, allocCents: tx.remainingCents }], 'sur', 'cheque-number', 'Numéro de chèque dans le libellé', { exact: true })));
  });
  if (out.length > 0) return out;

  const near = (r) => {
    const anchor = r.expectedDate || r.dueDate;
    if (!settled || !anchor) return true;
    return Math.abs(daysBetween(anchor, settled)) <= 30;
  };
  byReservation.forEach((list) => {
    const candidates = list.filter(near);
    const named = nameMatches(candidates[0] ? candidates[0].reservation.lastName : '', tx);
    const single = earliestPerAmount(candidates.filter((r) => Math.abs(r.openCents - tx.remainingCents) <= toleranceOf(r)));
    single.forEach((r) => out.push(proposal(tx, [{ receipt: r, allocCents: tx.remainingCents }], named ? 'probable' : 'verifier', 'direct',
      named ? 'Montant exact et nom du client dans le virement' : 'Montant exact, nom différent', { exact: true })));
    if (single.length === 0 && named && candidates.length > 0) {
      const next = [...candidates].sort((a, b) => String(a.dueDate || a.expectedDate || '').localeCompare(String(b.dueDate || b.expectedDate || '')))[0];
      const known = out.some((p) => p.allocations.some((a) => a.reservationId === next.reservationId && a.ledgerKey === next.ledgerKey));
      if (!known) {
        out.push(proposal(tx, [{ receipt: next, allocCents: Math.min(next.openCents, tx.remainingCents) }], 'verifier', 'direct',
          'Nom du client dans le virement, montant différent'));
      }
    }
    if (single.length === 0 && candidates.length > 1) {
      const found = smallestSubset(candidates.map((r) => ({ receipt: r, cents: r.openCents })), tx.remainingCents, () => 0);
      if (found && found.length > 1) {
        out.push(proposal(tx, found.map((f) => ({ receipt: f.receipt, allocCents: f.cents })), named ? 'probable' : 'verifier', 'direct',
          'Tout le séjour réglé en un virement'));
      }
    }
  });
  return out;
}

/**
 * Rule 15 — a guest who pays in two or three transfers: credits that all carry the client's name, settled
 * within 30 days of the receipts' anchor, whose sum is exactly one open receipt or all of them. Only for a
 * reservation no single credit matches exactly. Allocation follows the dialog's (oldest credit onto the
 * earliest due receipt).
 */
function splitProposals(transactions, receipts, singleExact) {
  const out = [];
  const byReservation = new Map();
  receipts.filter((r) => (r.channel === 'direct' || r.channel === 'link') && r.openCents > 0).forEach((r) => {
    if (!byReservation.has(r.reservationId)) byReservation.set(r.reservationId, []);
    byReservation.get(r.reservationId).push(r);
  });
  byReservation.forEach((open, reservationId) => {
    if (singleExact.has(reservationId)) return;
    const near = (tx) => open.some((r) => {
      const anchor = r.expectedDate || r.dueDate;
      return !anchor || !tx.settledAt || Math.abs(daysBetween(anchor, day(tx.settledAt))) <= SPLIT_WINDOW_DAYS;
    });
    const named = transactions.filter((tx) => (!tx.currency || tx.currency === 'EUR') && tx.remainingCents > 0
      && nameMatches(open[0].reservation.lastName, tx) && near(tx))
      .sort((a, b) => String(a.settledAt).localeCompare(String(b.settledAt))).slice(0, 12);
    if (named.length < 2) return;
    const targets = [...[...open].sort((a, b) => dueKey(a).localeCompare(dueKey(b)) || (a.order || 0) - (b.order || 0)).map((r) => ({ receipts: [r], cents: r.openCents })),
      ...(open.length > 1 ? [{ receipts: open, cents: open.reduce((s, r) => s + r.openCents, 0) }] : [])];
    const combos = [];
    for (let i = 0; i < named.length; i += 1) {
      for (let j = i + 1; j < named.length; j += 1) {
        combos.push([named[i], named[j]]);
        for (let k = j + 1; k < named.length && MAX_SPLIT_CREDITS >= 3; k += 1) combos.push([named[i], named[j], named[k]]);
      }
    }
    const found = combos.map((c) => ({ credits: c, target: targets.find((t) => c.reduce((s, x) => s + x.remainingCents, 0) === t.cents) }))
      .filter((c) => c.target)
      .sort((a, b) => a.credits.length - b.credits.length || targets.indexOf(a.target) - targets.indexOf(b.target));
    if (found.length === 0) return;
    const { credits, target } = found[0];
    const pairs = allocateFifo({ credits: credits.map((c) => ({ ...c, transactionId: c.id })), receipts: target.receipts });
    const allocations = [];
    pairs.forEach((p) => {
      const hit = allocations.find((a) => a.reservationId === p.reservationId && a.ledgerKey === p.ledgerKey);
      if (hit) hit.amountCents += p.amountCents; else allocations.push({ reservationId: p.reservationId, ledgerKey: p.ledgerKey, amountCents: p.amountCents });
    });
    out.push({
      id: `${credits.map((c) => c.id).join('+')}:${allocations.map((a) => `${a.reservationId}|${a.ledgerKey}`).join(',')}`,
      transactionId: credits[0].id, confidence: 'probable', source: 'direct-split', reason: `${credits.length} virements du client`,
      allocations, parts: credits.map((c) => ({ transactionId: c.id, amountCents: c.remainingCents })), pairs, exact: true,
    });
  });
  return out;
}

/**
 * @param {object} p
 * @param {object[]} p.transactions  credits with `remainingCents` > 0 (not outside, EUR)
 * @param {object[]} p.receipts      receipts with `openCents` (expected minus what is reconciled)
 * @param {Set<string>} p.discarded  `transactionId|reservationId|ledgerKey`
 * @param {object} p.settings        `{ patterns, batchPlatforms, acquiringFee, cardFeePercent, commissionRates, settlements }`
 * @param {object[]} [p.standalone] the card sales made outside any stay (`standaloneSales`), `{ date, cardCents }`
 * @returns {{ byTransaction: Object<string, {kind: string, proposal: object|null, alternatives: object[]}> }}
 */
function buildProposals({ transactions, receipts, discarded = new Set(), settings = {}, standalone = [] }) {
  const all = [];
  const kinds = {};
  transactions.forEach((tx) => {
    if (tx.currency && tx.currency !== 'EUR') { kinds[tx.id] = { kind: 'other' }; return; }
    const cls = classify(tx, settings);
    kinds[tx.id] = cls;
    let found = [];
    if (cls.kind === 'platform') found = platformProposals(tx, cls.platform, receipts, settings);
    else if (cls.kind === 'mollie') found = mollieProposals(tx, receipts, settings);
    else if (cls.kind === 'cardBatch') found = cardBatchProposals(tx, cls.date, receipts, standalone);
    else if (cls.kind === 'onlineBatch') found = onlineBatchProposals(tx, cls.date, receipts);
    else found = directProposals(tx, receipts);
    found.forEach((p) => {
      if (p.allocations.some((a) => discarded.has(`${tx.id}|${a.reservationId}|${a.ledgerKey}`))) return;
      all.push(p);
    });
  });

  const singleExact = new Set();
  all.filter((p) => p.exact).forEach((p) => p.allocations.forEach((a) => singleExact.add(a.reservationId)));
  splitProposals(transactions.filter((t) => classify(t, settings).kind === 'other'), receipts, singleExact).forEach((p) => {
    const txIds = p.parts.map((x) => x.transactionId);
    if (p.allocations.some((a) => txIds.some((id) => discarded.has(`${id}|${a.reservationId}|${a.ledgerKey}`)))) return;
    all.push(p);
  });

  const dist = (p) => {
    const tx = transactions.find((t) => t.id === p.transactionId);
    const head = p.allocations[0];
    const first = head ? receipts.find((r) => keyOf(r) === `${head.reservationId}|${head.ledgerKey}`) : null;
    const anchor = first && (first.expectedDate || first.dueDate);
    const d = tx && anchor ? daysBetween(anchor, day(tx.settledAt)) : 0;
    return Math.abs(d == null ? 0 : d);
  };
  const ordered = [...all].sort((a, b) => CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] || dist(a) - dist(b));
  const taken = new Set();
  const chosenTx = new Set();
  const byTransaction = {};
  transactions.forEach((tx) => { byTransaction[tx.id] = { kind: (kinds[tx.id] || { kind: 'other' }).kind, platform: (kinds[tx.id] || {}).platform || null, proposal: null, alternatives: [] }; });
  ordered.forEach((p) => {
    const slot = byTransaction[p.transactionId];
    const keys = p.allocations.map((a) => `${a.reservationId}|${a.ledgerKey}`);
    const txIds = p.parts ? p.parts.map((x) => x.transactionId) : [p.transactionId];
    if (txIds.every((id) => !chosenTx.has(id)) && keys.every((k) => !taken.has(k))) {
      txIds.forEach((id) => { byTransaction[id].proposal = p; chosenTx.add(id); });
      keys.forEach((k) => taken.add(k));
    } else slot.alternatives.push(p);
  });
  return { byTransaction };
}

module.exports = { buildProposals, classify, smallestSubset, normalize, textOf, nameMatches, daysBetween, DEFAULT_PATTERNS, DEFAULT_BATCH_PLATFORMS, CONFIDENCE_RANK };
