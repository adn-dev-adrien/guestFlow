/**
 * Pure helpers of the reservations model (specs/tech/architecture-boundaries.md rule 9): moved verbatim from the former
 * single file so the parts of the model (`reservations*Model.js`) share them without a factory.
 */

const paymentsPort = require('../ports/payments');
const { formatPlatformName } = require('../../catalogue/utils/platformNameFormat');
const { platformDisplayName } = require('../../../shared/attributionChannel');
const { formatDateNumeric } = require('../../../shared/dateFr');
const { extraLineKey, storedMidStayLines, resolveMidStaySplit } = require('../../pricing/utils/midStayExtras');
const { INSTALLMENT_REST_LABEL } = require('../../pricing/utils/pricing/settlement');
const { ADDED_GUESTS_TAX_LABEL } = require('../../../shared/platformPaidGuests');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { roundMoneyOrZero: round2, toCents } = require('../../../shared/money');
const { itemiseGap, planRestLines, EXTRA_GUEST_GAP_LABEL } = require('../../catalogue/utils/complementGapLines');
const { restoredPartyOf } = require('../utils/addedGuestsOffer');
const { roundMoneyStrict, roundMoneyOrZero: num } = require('../../../shared/money');
const { ARRIVAL_BUCKET_LABELS, historyMoney } = require('../utils/arrivalPaymentHistoryText');

// Label of the bath-linen line the arrival SAS may add (shared by the commit + the re-open
// reconstruction, like « Ménage »). specs/linen/sas-bath-linen-upsell.md §3.1 rule 4.
const BATH_LINEN_LABEL = 'Linge de toilette';
const BATHROBE_LABEL = 'Peignoir';
// The upsells of the arrival SAS, one list: the ménage, the linge de toilette and the peignoir (specs/linen/bathrobe-stay-option.md rule 10).
// Each is an intent (`added` tri-state, `offered`) and, for the two linen ones, a count.
const SAS_UPSELL_NAMES = ['cleaning', 'bathLinen', 'bathrobe'];
const upsellIntentsOf = (input = {}) => ({
  cleaning: { wanted: input.cleaningAdded, offered: input.cleaningOffered },
  bathLinen: { wanted: input.bathLinenAdded, offered: input.bathLinenOffered, count: input.bathLinenPersons },
  bathrobe: { wanted: input.bathrobeAdded, offered: input.bathrobeOffered, count: input.bathrobeCount },
});
const upsellLabelOf = (name, offer) => (name === 'cleaning' ? 'Ménage' : (name === 'bathLinen' ? BATH_LINEN_LABEL : ((offer && offer.title) || BATHROBE_LABEL)));
const upsellCountsOf = (intents) => ({ bathLinen: intents.bathLinen.count, bathrobe: intents.bathrobe.count });
const upsellIdsOf = (upsells) => new Set(SAS_UPSELL_NAMES.map((name) => upsells[name] && upsells[name].optionId).filter((id) => id != null).map(Number));
const anyUpsellDecided = (intents) => SAS_UPSELL_NAMES.some((name) => intents[name].wanted !== undefined);
// specs/platforms/platform-per-echeance-commission.md rule 3 — a commission is clamped to its échéance (net cash
// ≥ 0). The engine clamps it (`quote.<field>`), so the stored figure is the engine's whenever it gave
// one: storing the raw input let a 100 € commission on a 0 € acompte reach finance as a −100 € net.
function storedCommission(input, engineValue) {
  const entered = Math.max(0, Number(input));
  return engineValue != null && Number.isFinite(Number(engineValue)) ? Math.min(entered, Number(engineValue)) : entered;
}
// Origin shown on the « Nouvelles réservations » dashboard card (specs/planning/dashboard-ical-new-reservations.md
// rule 9): the iCal source, else « Site » for a paid website devis, else the channel set on the fiche.
function newReservationOriginLabel(row) {
  if (row.sourceType === 'ical') {
    return String(row.sourceName || '').trim()
      || (row.sourcePlatformKey ? formatPlatformName(row.sourcePlatformKey) : '');
  }
  if (row.siteDevisId) return 'Site';
  const platform = String(row.platform || '').trim();
  if (!platform) return '';
  return platform.toLowerCase() === 'direct' ? 'Direct' : platformDisplayName(platform);
}
// End-of-stay complement detail (JSON array) → lines, tolerant to NULL / legacy garbage.
function parseDetailLines(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
// Business error the controller maps to a 409 with its code (specs/sas/mid-stay-notes.md §4.3).
// specs/payments/disable-deposit-per-reservation.md rule 2 — no acompte, no acompte deadline. The posted date is
// only a fallback for a deposit the engine priced without dating it; it never survives a zero deposit.
function storedDepositDueDate(quote, postedDepositDueDate) {
  if (!(round2(quote.depositAmount) > 0)) return null;
  return quote.depositDueDate || postedDepositDueDate || null;
}
function midStayError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}
// Platform-sourced reservations carry `clientGrossAmount` (what the guest paid the platform, TTC).
// The owner's net stays in `finalPrice`. Commission = gross − net (clipped to 0). Null on direct bookings
// and on platform bookings without a recorded gross.
// specs/payments/caution-live-from-property.md §3 — the caution amount a reservation displays is LIVE from the
// property's current `defaultCautionAmount` until the caution is received, then FROZEN to the amount
// actually collected (stored in `reservations.cautionAmount`, frozen at receipt). Expects a row carrying
// `cautionReceived`, `cautionAmount` and `propertyDefaultCautionAmount`.
// specs/sas/arrival-departure-sas.md rule 31 — a stay whose check-in answered « Non » takes no caution: 0 until one is received.
function resolveEffectiveCaution(row) {
  if (!row) return 0;
  if (Number(row.cautionReceived || 0) === 1) return Number(row.cautionAmount || 0);
  if (Number(row.cautionWaived || 0) === 1) return 0;
  return Number(row.propertyDefaultCautionAmount || 0);
}
function deriveCommissionAmount(row) {
  if (!row) return null;
  if (String(row.platform || '').toLowerCase() === 'direct') return null;
  if (row.clientGrossAmount == null) return null;
  const gross = Number(row.clientGrossAmount);
  if (!Number.isFinite(gross)) return null;
  const net = Number(row.finalPrice || 0);
  return Math.max(0, roundMoneyStrict(gross - net));
}
// specs/sas/recall-unpaid-arrival-complement-at-checkout.md §3 rule 6 — itemise the arrival complement from a
// detailed reservation (the shape returned by getByIdWithDetails). Lines = the in-complement (non-offered)
// options / resources / custom options + the tourist-tax-in-complement line + a remainder line so the
// listed detail always sums to the authoritative `complementAmount`. Pure → unit-tested.
//
// specs/sas/sas-offer-complement-lines.md §4.3 — every line carries a `ref` = the row behind it, which is
// what lets the SAS offer it. With `includeOffered` (SAS payload only) the already-offered extras are
// listed too, at `amount: 0` with their real price in `originalAmount`, so a gesture can be undone; the
// listed detail still sums to `complementAmount`. Every other consumer (J-2 email, recall display) keeps
// the billed-lines-only view.
// Les extras d'une réservation détaillée, dans la forme que `midStayExtras` sait découper
// (`readExtraLines` fait le même travail depuis SQL ; ici la réservation est déjà chargée).
// Rule 85: the `lineKey` a later sale of an article carries (the article's first line keeps the legacy key, so it has none).
function laterLineKeys(table, rows) {
  const stored = (rows || []).filter((row) => Number(row.isCustom || 0) !== 1 && row.lineId != null);
  return new Map(keyLines(table, stored).filter((entry) => entry.key.startsWith('line:')).map((entry) => [entry.row, entry.key]));
}
function readExtraLinesFromDetailed(r) {
  const optionKeys = laterLineKeys('reservation_options', r.options);
  const resourceKeys = laterLineKeys('reservation_resources', r.resources);
  return [
    ...(r.options || []).map((o) => (Number(o.isCustom || 0) === 1
      ? {
        isCustom: true, title: o.description || o.title,
        totalPrice: Number(o.offered || 0) === 1 ? 0 : num(o.totalPrice != null ? o.totalPrice : o.amount),
        offered: Number(o.offered || 0), inComplement: Number(o.inComplement || 0),
      }
      : {
        optionId: Number(o.optionId),
        ...(optionKeys.has(o) ? { lineKey: optionKeys.get(o) } : {}),
        totalPrice: Number(o.offered || 0) === 1 ? 0 : num(o.totalPrice),
        offered: Number(o.offered || 0), inComplement: Number(o.inComplement || 0),
      })),
    ...(r.resources || []).map((res) => ({
      resourceId: Number(res.resourceId),
      ...(resourceKeys.has(res) ? { lineKey: resourceKeys.get(res) } : {}),
      totalPrice: Number(res.offered || 0) === 1 ? 0 : num(res.totalPrice),
      offered: Number(res.offered || 0), inComplement: Number(res.inComplement || 0),
    })),
  ];
}
function traceGroupDissolved(database, reservationId, group, bucket) {
  if (!group) return;
  const covered = group.buckets.map((b) => ARRIVAL_BUCKET_LABELS[b] || b).join(', ');
  const cause = bucket
    ? `« ${ARRIVAL_BUCKET_LABELS[bucket] || bucket} » n'est plus encaissé`
    : 'aucune échéance ne le porte plus';
  try {
    database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
      .run(reservationId, 'update', JSON.stringify([{
        field: 'arrivalPayment',
        label: "Paiement unique à l'arrivée",
        fromText: `${historyMoney(group.total)} le ${formatDateNumeric(group.at)} (${covered})`,
        toText: `dissous — ${cause}`,
      }]));
  } catch {
    // Pas de table d'historique (schémas de test minimaux) : la dissolution tient quand même.
  }
}
// specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — le marqueur d'appartenance du
// complément de fin de séjour : 1 = « c'est le SAS départ qui l'a encaissé », et lui seul peut donc le
// dé-payer. Miroir exact de `complementPaidAtArrival` côté arrivée. Gardés : plusieurs schémas de test
// minimaux n'ont pas la colonne, et l'encaissement lui-même ne doit pas en dépendre.
function markEndOfStayPaidAtDeparture(database, reservationId, value) {
  try {
    database.prepare('UPDATE reservations SET endOfStayComplementPaidAtDeparture = ? WHERE id = ?')
      .run(value ? 1 : 0, reservationId);
  } catch {
    // Pas de colonne ici : l'encaissement tient quand même.
  }
}
// specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 11 (audit R26 H1) — the end-of-stay complement is collected (books or
// caisse interne) and the departure SAS did not settle it: a row without the marker column reads as the SAS's own, as below.
function endOfStayCollectedElsewhere(row) {
  if (!row) return false;
  const collected = Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1;
  return collected && Number(row.endOfStayComplementPaidAtDeparture ?? 1) !== 1;
}
// Sans la colonne, on retombe sur le comportement d'avant la règle 9bis (le SAS défait ce qu'il
// trouve) : c'est le cas des schémas minimaux, qui ne connaissent aucun autre encaisseur.
function settledByThisSas(database, reservationId) {
  try {
    const row = database.prepare('SELECT endOfStayComplementPaidAtDeparture AS m FROM reservations WHERE id = ?').get(reservationId);
    return Number(row?.m || 0) === 1;
  } catch {
    return true;
  }
}
// specs/sas/arrival-payment-detail-and-adjustment.md rule 23 — the réduction and the pourboire belong to
// ONE payment; when that payment goes, they go with it. Guarded: several minimal test schemas have
// neither column, and there is then nothing to clear.
function clearArrivalPaymentAdjustment(database, reservationId) {
  try {
    database.prepare("UPDATE reservations SET arrivalPaymentReduction = NULL, arrivalPaymentTip = NULL, updatedAt = datetime('now') WHERE id = ?")
      .run(reservationId);
  } catch {
    // No adjustment columns here: nothing to clear.
  }
}
// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 23 — a tax forced to the complement or collected on
// arrival is whole there and keeps its name; the engine counts no addition on those.
function complementTaxIsAddition(r, tax) {
  const added = round2(r.touristTaxAddedGuestsAmount || 0);
  return added > 0 && round2(tax) === added;
}
// specs/sas/arrival-complement-gap-lines.md rules 11-12 — a closed plan's rest as the screens and e-mails list it: the tax inside it under its own name
// (the books' bucket on each line), then « Reste de l'échéancier ». `taxEuros` is the tax the complement holds itself. `installmentsBookedTaxCents` is
// attached by the loader (what the paid installments booked of the plan's tax); without it the books follow the label.
function installmentRestLines(r, rest, taxEuros) {
  const nights = (Array.isArray(r.nights) && r.nights.length) || Math.max(0, Math.round((Date.parse(r.endDate) - Date.parse(r.startDate)) / 86400000)) || 0;
  const planTaxCents = Math.max(0, toCents(r.touristTaxTotal || 0) - toCents(taxEuros || 0));
  const split = planRestLines({
    restCents: toCents(rest),
    planTaxCents,
    stayCents: Math.max(0, toCents(r.installmentsTarget || 0) - planTaxCents),
    paidCents: toCents(r.installmentsPaidAmount || 0),
    bookedTaxCents: r.installmentsBookedTaxCents == null ? null : Number(r.installmentsBookedTaxCents),
    rateCents: toCents(r.touristTaxRate || 0),
    nights,
  });
  const lines = split.taxLine ? [split.taxLine] : [];
  if (split.restCents > 0) {
    lines.push({ kind: 'installmentRest', label: INSTALLMENT_REST_LABEL, qty: 1, unitPrice: split.restCents / 100, amount: split.restCents / 100, ...split.restBooks });
  }
  return lines;
}
const installmentRestOf = (r, room) => require('../../pricing/utils/installmentPlan').restOfPlan(r, room);
// `against` — the amount the lines must sum to, when it is not the stored complement: the poste split of an ADJUSTED complement
// reads the auto amount (specs/sas/arrival-complement-gap-lines.md rule 7), so its gap is still itemised.
function arrivalComplementDetailFromReservation(r, { includeOffered = false, withLineIds = false, against = null } = {}) {
  if (!r) return { amount: 0, paid: 0, detail: [] };
  const lines = [];
  // specs/sas/mid-stay-extras-to-end-of-stay-complement.md §3.2 — une ligne « en complément » peut avoir
  // déjà quitté le complément d'ARRIVÉE : la part vendue en cours de séjour est facturée en fin de
  // séjour. La lister ici à son prix plein la faisait apparaître DEUX FOIS sur la carte fusionnée
  // (une fois côté arrivée, une fois côté fin de séjour) et rompait l'invariant de cette fonction —
  // « le détail somme au montant du complément » (Adrien, 2026-08-22). On retire donc la part
  // déplacée, clé par clé, avec le même découpage que le moteur et la comptabilité.
  const midStayByKey = { ...(resolveMidStaySplit(readExtraLinesFromDetailed(r), {
    baseline: r.arrivalExtrasBaseline,
    settled: Number(r.endOfStayComplementPaid || 0) === 1 || Number(r.endOfStayComplementPaidCash || 0) === 1,
    storedLines: storedMidStayLines(r.endOfStayComplementDetail),
    notes: r.midStaySettledNotes,
  }).byKey || {}) };
  // Consommée au fur et à mesure : deux lignes personnalisées de même libellé partagent une clé.
  const withoutMidStay = (line, real) => {
    const key = extraLineKey(line);
    const moved = Math.min(real, round2(midStayByKey[key] || 0));
    if (moved <= 0) return real;
    midStayByKey[key] = round2(midStayByKey[key] - moved);
    return round2(real - moved);
  };
  // `qty`/`unitPrice`/`kind` (specs/emails/j2-email-coffee-and-sas-complement.md) are additive: they let the
  // J-2 email render the same « label : qté × prix = total » lines as the SAS recap, and localise the
  // system labels (tax / remainder) per language. Existing consumers reading `label`/`amount` are
  // unaffected. `qty` mirrors the SAS: billedUnits, else quantity, else 1.
  const optionKeys = laterLineKeys('reservation_options', r.options);
  const resourceKeys = laterLineKeys('reservation_resources', r.resources);
  for (const o of (r.options || [])) {
    if (Number(o.inComplement || 0) !== 1) continue;
    const offered = Number(o.offered || 0) === 1;
    if (offered && !includeOffered) continue;
    const isCustom = Number(o.isCustom || 0) === 1;
    const full = round2(offered
      ? (o.originalTotalPrice != null ? o.originalTotalPrice : o.totalPrice)
      : (o.totalPrice != null ? o.totalPrice : o.originalTotalPrice));
    const real = offered ? full : withoutMidStay(
      isCustom ? { isCustom: true, title: o.description || o.title } : { optionId: Number(o.optionId), ...(optionKeys.has(o) ? { lineKey: optionKeys.get(o) } : {}) },
      full,
    );
    if (real <= 0) continue;
    lines.push({
      kind: 'option', label: String(o.title || o.description || 'Extra').trim(),
      qty: Number(o.billedUnits || o.quantity || 1), unitPrice: round2(o.unitPrice),
      amount: offered ? 0 : real,
      ref: { kind: isCustom ? 'custom' : 'option', id: Number(isCustom ? o.customOptionId : o.optionId), ...(withLineIds && !isCustom && o.lineId != null ? { lineId: Number(o.lineId) } : {}) },
      ...(offered ? { offered: 1, originalAmount: real } : {}),
    });
  }
  for (const res of (r.resources || [])) {
    if (Number(res.inComplement || 0) !== 1) continue;
    const offered = Number(res.offered || 0) === 1;
    if (offered && !includeOffered) continue;
    const full = round2(offered
      ? (res.originalTotalPrice != null ? res.originalTotalPrice : res.totalPrice)
      : (res.totalPrice != null ? res.totalPrice : res.originalTotalPrice));
    const real = offered ? full : withoutMidStay({ resourceId: Number(res.resourceId), ...(resourceKeys.has(res) ? { lineKey: resourceKeys.get(res) } : {}) }, full);
    if (real <= 0) continue;
    lines.push({
      kind: 'resource', label: String(res.name || 'Ressource').trim(),
      qty: Number(res.billedUnits || res.quantity || 1), unitPrice: round2(res.unitPrice),
      amount: offered ? 0 : real,
      ref: { kind: 'resource', id: Number(res.resourceId), ...(withLineIds && res.lineId != null ? { lineId: Number(res.lineId) } : {}) },
      ...(offered ? { offered: 1, originalAmount: real } : {}),
    });
  }
  // specs/platforms/platform-extra-guest-complement.md §3.5 — the guests added after the brut was entered.
  const extraGuestsReal = round2(r.extraGuestComplementSurcharge || 0);
  if (extraGuestsReal > 0) {
    const offered = Number(r.extraGuestSurchargeOffered || 0) === 1;
    if (!offered || includeOffered) {
      const count = Number(r.extraGuestComplementCount || 1);
      lines.push({
        kind: 'extraGuests', label: 'Voyageurs ajoutés',
        qty: count, unitPrice: round2(extraGuestsReal / count),
        amount: offered ? 0 : extraGuestsReal,
        ref: { kind: 'extraGuests', id: 0 },
        ...(offered ? { offered: 1, originalAmount: extraGuestsReal } : {}),
      });
    }
  }
  const tax = round2(r.touristTaxInComplementAmount || 0);
  if (tax > 0) {
    const isAddition = complementTaxIsAddition(r, tax);
    lines.push({
      kind: 'tax', label: isAddition ? ADDED_GUESTS_TAX_LABEL : 'Taxe de séjour', qty: 1, unitPrice: tax, amount: tax,
      ...(isAddition ? { addedGuests: true } : {}),
    });
  }
  const amount = round2(r.complementAmount || 0);
  const listed = round2(lines.reduce((s, l) => s + l.amount, 0));
  let remainder = round2((against != null && Number.isFinite(Number(against)) ? round2(against) : amount) - listed);
  // Rule 58 — that rest rides this complement on a line of its own; the lines still sum to the complement.
  const planRest = installmentRestOf(r, remainder);
  if (planRest > 0) {
    lines.push(...installmentRestLines(r, planRest, tax));
    remainder = round2(remainder - planRest);
  }
  if (remainder > 0.01) {
    // specs/sas/arrival-complement-gap-lines.md rules 1-2 — the auto-gap, line by line; a closed plan's rest and a collected complement keep the single line.
    const itemised = planRest > 0 || Number(r.complementPaid || 0) === 1 ? null : itemiseGap({ gapCents: toCents(remainder), basis: r.complementGapBasis });
    // specs/sas/offer-whole-complement.md rules 1, 5 — the lines the added people explain leave with them; the single remainder is a gap too.
    const restored = itemised ? restoredPartyOf(r) : null;
    if (itemised) lines.push(...itemised.map((l) => (restored && (l.kind === 'gapTax' || l.label === EXTRA_GUEST_GAP_LABEL) ? { ...l, addedGuests: true } : l)));
    else lines.push({ kind: 'remainder', key: 'gap:remainder', label: "Complément d'arrivée", qty: 1, unitPrice: remainder, amount: remainder });
  }
  return { amount, paid: Number(r.complementPaid || 0) === 1 ? 1 : 0, detail: lines };
}
// specs/plugins/plugins-phase-3a-online-payment.md rule 39 — a bucket collected at arrival retires its open payment link at
// once (rule 23), so a payment landing before the next poll meets a settled bucket instead of a live link.
function retireSettledLinksOf(database) {
  try { paymentsPort.retireSettledLinksIn(database); } catch { /* no link table: nothing to retire */ }
}

module.exports = { BATHROBE_LABEL, BATH_LINEN_LABEL, SAS_UPSELL_NAMES, anyUpsellDecided, arrivalComplementDetailFromReservation, clearArrivalPaymentAdjustment, complementTaxIsAddition, installmentRestLines, deriveCommissionAmount, endOfStayCollectedElsewhere, markEndOfStayPaidAtDeparture, midStayError, newReservationOriginLabel, parseDetailLines, resolveEffectiveCaution, retireSettledLinksOf, settledByThisSas, storedCommission, storedDepositDueDate, traceGroupDissolved, upsellCountsOf, upsellIdsOf, upsellIntentsOf, upsellLabelOf };
