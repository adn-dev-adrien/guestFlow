/**
 * Per-line per-bucket contribution capture (spec force-item-to-complement.md).
 *
 * Captures `acompteContribTtc` / `soldeContribTtc` snapshots on a reservation's child lines +
 * reservation-level `accommodation*ContribTtc` / `touristTax*ContribTtc` at each
 * `depositPaid` / `balancePaid` 0→1 flip. The snapshot freezes the per-bucket attribution at
 * the moment the encaissement is recorded, so the accounting export keeps reading the original
 * numbers even if a line's price grows afterwards (= no cross-contamination).
 *
 * Distribution rules:
 *   - Forced lines (`inComplement = 1`) keep their contribs NULL — they live 100 % in the
 *     Complément entry, never in Acompte / Solde.
 *   - Offered lines (`totalPrice = 0`) contribute 0 — captured as 0, not NULL, so the
 *     conservation invariant still sums cleanly.
 *   - Non-forced, non-offered lines on the deposit flip: `totalPrice × depositPercent`, where
 *     `depositPercent = depositAmount / preArrivalAmount`.
 *   - On the balance flip: `totalPrice - acompteContribTtc` if the line already had an acompte
 *     snapshot (pre-deposit item), else `totalPrice` (item added between deposit and balance).
 *   - Conservation: SUM of captured contribs must equal the encaissement amount (depositAmount
 *     on the deposit flip, balanceAmount on the balance flip) within ±0.01 € tolerance.
 *
 * Un-flip (1→0) clears all contribs for that bucket back to NULL.
 *
 * Caller MUST wrap this together with the payment-field UPDATE in a single transaction so
 * capture + flip succeed or fail atomically.
 */

const { quoteStoredReservation } = require('../../reservations/utils/storedReservationQuote');
const { clearRemovedLineContribs } = require('../../reservations/utils/removedLineContribs');
const { readComplementPaidSplit } = require('../../reservations/utils/complementPaidSplit');
const { extraLineKey } = require('../../pricing/utils/pricing/storedLines');
const { keyLines } = require('../../pricing/utils/pricing/lineKeys');
const { netOfStayDiscount } = require('../../pricing/utils/stayDiscountStored');

const CONSERVATION_TOLERANCE_EUR = 0.01;

const { roundMoney: roundCents } = require('../../../shared/money');
const { notDepartureCharge } = require('../../reservations/utils/departureChargeLines');

function computeAccommodationTtc(quote) {
  // Accommodation portion of finalPrice = finalPrice - options - resources (TTC, before tax).
  // optionsTotal already includes the offered=0 customs; resourcesTotal idem.
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 16 — the added guests' supplement is in finalPrice
  // but collected with the complement: left here, it made the solde's capture refuse the flip.
  const accommodation = Number(quote.finalPrice || 0) - Number(quote.optionsTotal || 0) - Number(quote.resourcesTotal || 0)
    - Number(quote.extraGuestComplementSurcharge || 0);
  return roundCents(Math.max(0, accommodation));
}

function isLineForced(line) {
  return Number(line?.inComplement || 0) === 1;
}

/**
 * Capture per-bucket contribs at a `depositPaid` / `balancePaid` 0→1 flip.
 * Throws if the conservation invariant is violated (caller's transaction rolls back).
 *
 * @param {object} args
 * @param {Database} args.db        better-sqlite3 connection
 * @param {object}   args.reservation Full reservation row (incl. new force-item fields)
 * @param {'deposit'|'balance'} args.bucket
 */
function captureContribsOnFlip({ db, reservation, bucket }) {
  if (bucket !== 'deposit' && bucket !== 'balance') {
    throw new Error(`Unknown bucket: ${bucket}`);
  }

  const pricedQuote = quoteStoredReservation(db, reservation);
  if (pricedQuote.error) {
    throw new Error(`Engine error during contrib capture: ${pricedQuote.error}`);
  }
  // specs/devis/devis-discount-line.md rule 7 — a payment is split over each family's revenue net of the stay discount's share of it.
  const quote = netOfStayDiscount(pricedQuote);

  const encaissementAmount = bucket === 'deposit'
    ? roundCents(reservation.depositAmount || 0)
    : roundCents(reservation.balanceAmount || 0);
  const preArrivalAmount = roundCents(quote.preArrivalAmount || 0);
  // specs/tourist-tax/tourist-tax-on-solde.md — the acompte covers the ACCOMMODATION only (no tourist tax); the whole
  // pre-arrival tax rides on the solde. So the deposit fraction is computed on `accommodationPreArrival`
  // (accommodation/options/resources, no tax) and the deposit's tax contrib is 0. Fallback to
  // preArrivalAmount for safety on quotes that predate the field.
  const accommodationPreArrival = roundCents(quote.accommodationPreArrival != null ? quote.accommodationPreArrival : (quote.preArrivalAmount || 0));

  // Bucket fraction of the non-forced pre-arrival amount. On the deposit flip this is the
  // depositPercent applied at quote time; on the balance flip it's the remainder. Both are
  // derived from the engine's `preArrivalAmount`, which already excludes forced items + the
  // complement-routed tax — so the fraction can only be > 0 for non-forced contributors.
  const taxRoutedToComplement = Boolean(quote.touristTaxCollectedOnArrival || quote.touristTaxInComplement);
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 13 — the added tax rides the complement, not the solde.
  const taxFullTtc = roundCents(Number(quote.touristTaxTotal || 0) - Number(quote.touristTaxAddedGuestsAmount || 0));
  const accommodationTtc = computeAccommodationTtc(quote);

  // ── DEPOSIT capture ─────────────────────────────────────────────────────
  if (bucket === 'deposit') {
    if (accommodationPreArrival <= 0) {
      // No pre-arrival amount → encaissement should be 0; trivially conserved.
      assertConservation(0, encaissementAmount, 'deposit (empty preArrival)');
      writeDepositContribs(db, reservation, quote, {
        optionLine: (line) => (isLineForced(line) ? null : (Number(line.offered) ? 0 : 0)),
        customLine: (line) => (isLineForced(line) ? null : 0),
        resourceLine: (line) => (isLineForced(line) ? null : 0),
        accommodation: 0,
        tax: taxRoutedToComplement ? 0 : 0,
      });
      return;
    }

    // specs/tourist-tax/tourist-tax-on-solde.md — fraction of the ACCOMMODATION the acompte represents (tax excluded).
    const depositPercent = encaissementAmount / accommodationPreArrival;
    const optionContribsByOptionId = new Map();
    const customContribsByCustomId = new Map();
    const resourceContribsByResourceId = new Map();

    for (const line of quote.optionLines || []) {
      if (line.isCustom) continue;
      if (isLineForced(line)) {
        optionContribsByOptionId.set(extraLineKey(line), null);
        continue;
      }
      // Auto-options (line.optionId set, never in selectedOptions) still get a contrib so the
      // sum reconciles. Offered → totalPrice 0 → contrib 0.
      optionContribsByOptionId.set(extraLineKey(line), roundCents(Number(line.totalPrice || 0) * depositPercent));
    }
    for (const line of quote.optionLines || []) {
      if (!line.isCustom) continue;
      // Custom options must be keyed by `customOptionId`; the engine surfaces it when provided.
      if (line.customOptionId == null) continue;
      if (isLineForced(line)) {
        customContribsByCustomId.set(Number(line.customOptionId), null);
        continue;
      }
      customContribsByCustomId.set(Number(line.customOptionId), roundCents(Number(line.totalPrice || 0) * depositPercent));
    }
    for (const line of quote.resourceLines || []) {
      if (isLineForced(line)) {
        resourceContribsByResourceId.set(extraLineKey(line), null);
        continue;
      }
      resourceContribsByResourceId.set(extraLineKey(line), roundCents(Number(line.totalPrice || 0) * depositPercent));
    }

    const accommodationContrib = roundCents(accommodationTtc * depositPercent);
    // specs/tourist-tax/tourist-tax-on-solde.md — the acompte never carries the tourist tax; it's 100 % on the solde.
    const taxContrib = 0;

    // Conservation: sum of all non-NULL contribs must equal encaissementAmount.
    const sumContribs = sumNonNull([
      ...optionContribsByOptionId.values(),
      ...customContribsByCustomId.values(),
      ...resourceContribsByResourceId.values(),
      accommodationContrib,
      taxContrib,
    ]);
    const drift = encaissementAmount - sumContribs;
    if (Math.abs(drift) > CONSERVATION_TOLERANCE_EUR) {
      throw new Error(`Conservation invariant violated on deposit capture: encaissement=${encaissementAmount}€, sum=${sumContribs}€, drift=${drift}€`);
    }
    // Absorb rounding drift on the accommodation contrib (largest single bucket → least relative skew).
    const adjustedAccommodation = roundCents(accommodationContrib + drift);

    applyDepositContribsToDb(db, reservation, {
      optionContribsByOptionId,
      customContribsByCustomId,
      resourceContribsByResourceId,
      accommodation: adjustedAccommodation,
      tax: taxContrib,
    });
    return;
  }

  // ── BALANCE capture ─────────────────────────────────────────────────────
  // For each non-forced line: balance = totalPrice − (acompteContribTtc || 0). If the line had
  // no acompte snapshot (added between deposit and balance), it goes 100 % in the balance.
  const optionContribsByOptionId = new Map();
  const customContribsByCustomId = new Map();
  const resourceContribsByResourceId = new Map();

  const optionAcompteByOptionId = acompteByLineKey(db, 'reservation_options', reservation.id);
  const customDbRows = db.prepare(`SELECT id as customOptionId, acompteContribTtc FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(db)}`).all(reservation.id);
  const customAcompteByCustomId = new Map(customDbRows.map((r) => [Number(r.customOptionId), r.acompteContribTtc]));
  const resourceAcompteByResourceId = acompteByLineKey(db, 'reservation_resources', reservation.id);

  for (const line of quote.optionLines || []) {
    if (line.isCustom) continue;
    if (isLineForced(line)) {
      optionContribsByOptionId.set(extraLineKey(line), null);
      continue;
    }
    const acompte = optionAcompteByOptionId.get(extraLineKey(line));
    const totalPrice = Number(line.totalPrice || 0);
    const solde = acompte == null ? totalPrice : Math.max(0, totalPrice - Number(acompte));
    optionContribsByOptionId.set(extraLineKey(line), roundCents(solde));
  }
  for (const line of quote.optionLines || []) {
    if (!line.isCustom || line.customOptionId == null) continue;
    if (isLineForced(line)) {
      customContribsByCustomId.set(Number(line.customOptionId), null);
      continue;
    }
    const acompte = customAcompteByCustomId.get(Number(line.customOptionId));
    const totalPrice = Number(line.totalPrice || 0);
    const solde = acompte == null ? totalPrice : Math.max(0, totalPrice - Number(acompte));
    customContribsByCustomId.set(Number(line.customOptionId), roundCents(solde));
  }
  for (const line of quote.resourceLines || []) {
    if (isLineForced(line)) {
      resourceContribsByResourceId.set(extraLineKey(line), null);
      continue;
    }
    const acompte = resourceAcompteByResourceId.get(extraLineKey(line));
    const totalPrice = Number(line.totalPrice || 0);
    const solde = acompte == null ? totalPrice : Math.max(0, totalPrice - Number(acompte));
    resourceContribsByResourceId.set(extraLineKey(line), roundCents(solde));
  }

  const accommodationAcompte = Number(reservation.accommodationAcompteContribTtc != null ? reservation.accommodationAcompteContribTtc : 0);
  const accommodationContrib = roundCents(Math.max(0, accommodationTtc - accommodationAcompte));
  const taxAcompte = Number(reservation.touristTaxAcompteContribTtc != null ? reservation.touristTaxAcompteContribTtc : 0);
  // Tax routed to complement contributes 0 to the balance even if it grew.
  const taxContrib = taxRoutedToComplement ? 0 : roundCents(Math.max(0, taxFullTtc - taxAcompte));

  const sumContribs = sumNonNull([
    ...optionContribsByOptionId.values(),
    ...customContribsByCustomId.values(),
    ...resourceContribsByResourceId.values(),
    accommodationContrib,
    taxContrib,
  ]);
  const drift = encaissementAmount - sumContribs;
  if (Math.abs(drift) > CONSERVATION_TOLERANCE_EUR) {
    throw new Error(`Conservation invariant violated on balance capture: encaissement=${encaissementAmount}€, sum=${sumContribs}€, drift=${drift}€`);
  }
  const adjustedAccommodation = roundCents(accommodationContrib + drift);

  applyBalanceContribsToDb(db, reservation, {
    optionContribsByOptionId,
    customContribsByCustomId,
    resourceContribsByResourceId,
    accommodation: adjustedAccommodation,
    tax: taxContrib,
  });
}

/**
 * Clear all `acompteContribTtc` (deposit un-flip) or `soldeContribTtc` (balance un-flip)
 * across the reservation's children + reservation row.
 */
function clearContribsOnUnflip({ db, reservationId, bucket }) {
  const colName = bucket === 'deposit' ? 'acompteContribTtc' : 'soldeContribTtc';
  const reservationCol = bucket === 'deposit' ? 'accommodationAcompteContribTtc' : 'accommodationSoldeContribTtc';
  const reservationTaxCol = bucket === 'deposit' ? 'touristTaxAcompteContribTtc' : 'touristTaxSoldeContribTtc';
  db.prepare(`UPDATE reservation_options SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
  db.prepare(`UPDATE reservation_custom_options SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
  db.prepare(`UPDATE reservation_resources SET ${colName} = NULL WHERE reservationId = ?`).run(reservationId);
  db.prepare(`UPDATE reservations SET ${reservationCol} = NULL, ${reservationTaxCol} = NULL WHERE id = ?`).run(reservationId);
  clearRemovedLineContribs(db, reservationId, bucket);
}

function sumNonNull(values) {
  return roundCents(values.reduce((sum, v) => sum + (v == null ? 0 : Number(v)), 0));
}

function assertConservation(sum, encaissement, label) {
  const drift = Math.abs(encaissement - sum);
  if (drift > CONSERVATION_TOLERANCE_EUR) {
    throw new Error(`Conservation invariant violated on ${label}: encaissement=${encaissement}€, sum=${sum}€, drift=${drift}€`);
  }
}

const ARTICLE_COLUMN = { reservation_options: 'optionId', reservation_resources: 'resourceId' };

// Rule 85: the stored lines of one table keyed like the engine's (an article's first line `opt:<id>` / `res:<id>`, a later one by its
// `lineRef`), with the column that addresses exactly that row. A schema that predates `lineId` addresses the article, as it always did.
function storedLineKeys(db, table, reservationId) {
  const article = ARTICLE_COLUMN[table];
  const hasLineId = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === 'lineId');
  const rows = db.prepare(`SELECT ${hasLineId ? 'lineId, ' : ''}${article}, acompteContribTtc FROM ${table} WHERE reservationId = ?`).all(reservationId);
  return keyLines(table, rows).map(({ row, key }) => ({
    key, acompteContribTtc: row.acompteContribTtc, where: hasLineId ? ['lineId', row.lineId] : [article, row[article]],
  }));
}

function acompteByLineKey(db, table, reservationId) {
  return new Map(storedLineKeys(db, table, reservationId).map((entry) => [entry.key, entry.acompteContribTtc]));
}

function writeContribsByLineKey(db, table, column, reservationId, valuesByKey) {
  for (const entry of storedLineKeys(db, table, reservationId)) {
    if (!valuesByKey.has(entry.key)) continue;
    db.prepare(`UPDATE ${table} SET ${column} = ? WHERE reservationId = ? AND ${entry.where[0]} = ?`).run(valuesByKey.get(entry.key), reservationId, entry.where[1]);
  }
}

function applyDepositContribsToDb(db, reservation, contribs) {
  writeContribsByLineKey(db, 'reservation_options', 'acompteContribTtc', reservation.id, contribs.optionContribsByOptionId);
  const upCustom = db.prepare('UPDATE reservation_custom_options SET acompteContribTtc = ? WHERE reservationId = ? AND id = ?');
  for (const [customOptionId, value] of contribs.customContribsByCustomId) {
    upCustom.run(value, reservation.id, customOptionId);
  }
  writeContribsByLineKey(db, 'reservation_resources', 'acompteContribTtc', reservation.id, contribs.resourceContribsByResourceId);
  db.prepare(`
    UPDATE reservations SET accommodationAcompteContribTtc = ?, touristTaxAcompteContribTtc = ? WHERE id = ?
  `).run(contribs.accommodation, contribs.tax, reservation.id);
}

function applyBalanceContribsToDb(db, reservation, contribs) {
  writeContribsByLineKey(db, 'reservation_options', 'soldeContribTtc', reservation.id, contribs.optionContribsByOptionId);
  const upCustom = db.prepare('UPDATE reservation_custom_options SET soldeContribTtc = ? WHERE reservationId = ? AND id = ?');
  for (const [customOptionId, value] of contribs.customContribsByCustomId) {
    upCustom.run(value, reservation.id, customOptionId);
  }
  writeContribsByLineKey(db, 'reservation_resources', 'soldeContribTtc', reservation.id, contribs.resourceContribsByResourceId);
  db.prepare(`
    UPDATE reservations SET accommodationSoldeContribTtc = ?, touristTaxSoldeContribTtc = ? WHERE id = ?
  `).run(contribs.accommodation, contribs.tax, reservation.id);
}

/**
 * specs/payments/reservation-payment-ledger.md rule 37 — the split of a bucket recorded although its capture
 * failed (stored amounts that drifted from today's engine). The money is booked on the stored amounts:
 * the tourist tax the export puts on this entry, the rest on the accommodation and the lines still
 * owed, pro rata — never the whole entry on the tax account.
 */
function captureStoredSplit({ db, reservation, bucket }) {
  let routedToComplement = Boolean(Number(reservation.touristTaxInComplement || 0));
  let complementSurcharge = 0;
  try {
    const quote = quoteStoredReservation(db, reservation);
    routedToComplement = Boolean(quote.touristTaxCollectedOnArrival || quote.touristTaxInComplement);
    complementSurcharge = Number(quote.extraGuestComplementSurcharge || 0);
  } catch { /* the stored flag decides */ }
  const isDeposit = bucket === 'deposit';
  const field = isDeposit ? 'acompteContribTtc' : 'soldeContribTtc';
  const amount = roundCents(isDeposit ? reservation.depositAmount : reservation.balanceAmount);
  // Mirrors the export: the balance carries the whole tourist tax (capped by the entry); a tax share an
  // older acompte captured is reclassed onto the acompte and taken off this accommodation by the export.
  const tax = isDeposit || routedToComplement ? 0 : roundCents(Math.min(
    Number(reservation.touristTaxTotal || 0) - Number(reservation.touristTaxAddedGuestsAmount || 0),
    amount,
  ));
  const reclass = isDeposit || routedToComplement ? 0 : roundCents(reservation.touristTaxAcompteContribTtc);
  // What is left to collect on each pre-arrival line (forced and offered lines are not on the schedule),
  // the accommodation taking the rest — the same pro-rata the export's stored-money path uses.
  const lineIdOr = (table, fallback) => (db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === 'lineId') ? 'lineId' : fallback);
  const tables = [
    ['reservation_options', lineIdOr('reservation_options', 'optionId')],
    ['reservation_custom_options', 'id'],
    ['reservation_resources', lineIdOr('reservation_resources', 'resourceId')],
  ];
  const lines = [];
  let linesTotal = 0;
  for (const [table, key] of tables) {
    const totalCol = table === 'reservation_custom_options'
      ? 'CASE WHEN COALESCE(offered, 0) = 1 THEN 0 ELSE amount END' : 'totalPrice';
    for (const l of db.prepare(`SELECT ${key} AS k, ${totalCol} AS total, COALESCE(inComplement, 0) AS forced,
      COALESCE(offered, 0) AS offered, acompteContribTtc FROM ${table} WHERE reservationId = ?${table === 'reservation_custom_options' ? notDepartureCharge(db) : ''}`).all(reservation.id)) {
      linesTotal += Number(l.total || 0);
      if (Number(l.forced) === 1 || Number(l.offered) === 1) continue;
      const left = Math.max(0, Number(l.total || 0) - (isDeposit ? 0 : Number(l.acompteContribTtc || 0)));
      lines.push({ table, key, k: l.k, left });
    }
  }
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 16 — the added guests' supplement is the complement's.
  const accommodationLeft = Math.max(0, Number(reservation.finalPrice || 0) - linesTotal - complementSurcharge
    - (isDeposit ? 0 : Number(reservation.accommodationAcompteContribTtc || 0)));
  const toShare = roundCents(amount - tax);
  const base = lines.reduce((sum, l) => sum + l.left, 0) + accommodationLeft;
  const ratio = base > 0 ? toShare / base : 0;
  let shared = 0;
  for (const l of lines) {
    const value = roundCents(l.left * ratio);
    shared += value;
    db.prepare(`UPDATE ${l.table} SET ${field} = ? WHERE reservationId = ? AND ${l.key} = ?`).run(value, reservation.id, l.k);
  }
  const accommodation = roundCents(toShare - shared + reclass);
  if (isDeposit) {
    db.prepare('UPDATE reservations SET accommodationAcompteContribTtc = ?, touristTaxAcompteContribTtc = 0 WHERE id = ?')
      .run(accommodation, reservation.id);
  } else {
    db.prepare('UPDATE reservations SET accommodationSoldeContribTtc = ?, touristTaxSoldeContribTtc = ? WHERE id = ?')
      .run(accommodation, tax, reservation.id);
  }
}

/**
 * Whether any schedule bucket of the reservation already carries a per-line contribution. The export
 * picks its path per RESERVATION (accountingModel `hasContribs`): a first contribution flips every
 * entry of the stay onto the per-line path, where an older bucket recorded without one reads 0.
 */
function hasAnyContrib(db, reservationId) {
  const q = (sql) => db.prepare(sql).get(reservationId);
  const own = q(`SELECT 1 AS hit FROM reservations WHERE id = ? AND (accommodationAcompteContribTtc IS NOT NULL
    OR accommodationSoldeContribTtc IS NOT NULL OR touristTaxAcompteContribTtc IS NOT NULL OR touristTaxSoldeContribTtc IS NOT NULL)`);
  if (own) return true;
  return ['reservation_options', 'reservation_custom_options', 'reservation_resources'].some((table) => Boolean(
    q(`SELECT 1 AS hit FROM ${table} WHERE reservationId = ? AND (acompteContribTtc IS NOT NULL OR soldeContribTtc IS NOT NULL) LIMIT 1`),
  ));
}

/**
 * The ONE capture of a schedule bucket for every path that records money — a mark on the fiche, an
 * online payment, the single payment at the door, the SAS stay payment (specs/reservation-payment-
 * ledger.md rule 42). The engine-replayed split first; when its conservation invariant fails (stored
 * amounts that drifted from today's engine), the stored-amount split; and only if that fails too, no
 * split at all — logged, never thrown: money received is never lost to its accounting split.
 * Each attempt runs in its own savepoint, so a failure leaves nothing half-written.
 *
 * @returns {'captured'|'stored'|'legacy'|'none'}
 */
function captureBucketSplit({ db, reservation, bucket, log = console }) {
  try {
    db.transaction(() => captureContribsOnFlip({ db, reservation, bucket }))();
    return 'captured';
  } catch (err) {
    // specs/payments/reservation-payment-ledger.md rule 46 — on a reservation with no contribution yet, the
    // whole stay is exported on the stored-money path; a stored split here would be its FIRST
    // contribution and would flip every earlier entry (an acompte recorded without one) to 0 — out of
    // a month possibly already exported. Leave it NULL: the stored-money path books it as before.
    // Reading of 2026-11-05 (audit R22-3): a solde ticked while its acompte is still owed has no earlier entry to flip,
    // so it takes the stored split from its first entry and a later save can no longer rewrite it.
    const soldeBeforeAcompte = bucket === 'balance' && reservation
      && Number(reservation.depositPaid || 0) !== 1 && Number(reservation.depositAmount || 0) > 0;
    // Reading of 2026-11-05 (R22 verification) — nor does a collected complement whose split is frozen: it never reads
    // the contribs. Left NULL, this bucket's entry would stay a live pro rata of the fiche, which a later save rewrites.
    const afterFrozenComplement = reservation && Number(reservation.complementPaid || 0) === 1 && readComplementPaidSplit(reservation)
      && Number(reservation[bucket === 'deposit' ? 'balancePaid' : 'depositPaid'] || 0) !== 1;
    try {
      if (reservation && !soldeBeforeAcompte && !afterFrozenComplement && !hasAnyContrib(db, reservation.id)) return 'legacy';
    } catch (errCheck) {
      log.error(`[payments] reservation ${reservation && reservation.id}: contribution check failed on ${bucket} — ${errCheck.message}`);
      return 'none';
    }
    try {
      db.transaction(() => captureStoredSplit({ db, reservation, bucket }))();
      return 'stored';
    } catch (err2) {
      log.error(`[payments] reservation ${reservation && reservation.id}: no split captured on ${bucket} — ${err.message} / ${err2.message}`);
      return 'none';
    }
  }
}

// Stub used only by the (preArrivalAmount === 0) edge case above; the real write happens through
// applyDepositContribsToDb. Kept inline-named so the empty-stay branch is explicit.
function writeDepositContribs() { /* no-op: 0-eur stays never persist contribs */ }

module.exports = {
  hasAnyContrib,
  computeAccommodationTtc,
  captureStoredSplit,
  captureBucketSplit,
  captureContribsOnFlip,
  clearContribsOnUnflip,
  CONSERVATION_TOLERANCE_EUR,
};
