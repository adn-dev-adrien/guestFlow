/**
 * The accounting split of the arrival complement, frozen the moment it is collected
 * (specs/accounting/accounting-books-the-money-collected.md rule 16, audit R22-6a, 2026-11-05).
 *
 * A complement's entry was derived live from the lines and the tax, so any later save rewrote it, possibly in a month
 * the accountant already imported: the tax that rose ate its revenue, a party change sent it from the accommodation to
 * the prestations. What it collected is therefore computed once, here, with the export's own rules as they read at the
 * flip, and stored on the stay (`reservations.complementPaidSplit`, JSON, the same shape as an installment's `paidSplit`):
 *
 *   { taxCents, accommodationCents, optionsCents, resourcesCents, lines: [{ key, label, bucket, cents }] }
 *
 * They add up to the complement. `lines` names what each line collected. What rises afterwards is
 * claimed at the end of stay (mid-stay-extras rule 20). NULL on a complement collected before the column, or adjusted by
 * the operator (his stored allocation decides, specs/sas/adjustable-complement-amounts.md §3.6): those read as they did.
 */

const { buildPerLineData } = require('./storedMoneySplit');
const { parseComplementAllocation } = require('./complementAllocation');
const { extraLineKey } = require('../../pricing/utils/midStayExtras');
const { gapParts } = require('../../catalogue/utils/complementGapLines');
const { taxRidesTheComplement } = require('../../pricing/utils/touristTaxFreeze');
const { readingOf, fallCents, booksOfDeclared } = require('../../pricing/utils/touristTaxFall');
const { soldeBooksShare, soldeTaxOnBooksCents } = require('../../pricing/utils/touristTaxBooksHeld');
const { planShortfall } = require('../../pricing/utils/installmentPlan');
const { planBaseCents, computeInstallmentPaidSplit, parsePaidSplit } = require('../../payments/utils/installmentPaidSplit');
const complementPaidSplitModel = require('../models/complementPaidSplitModel');

// The rounding the export absorbs on the last credit of a contrib-driven entry.
const RESIDUE_TOLERANCE_CENTS = 2;

const { toCents: cents } = require('../../../shared/money');
const nz = (value) => (value == null ? 0 : Number(value));

function allLines(db, perLine) {
  const titleOf = (find, id) => (id == null ? '' : (find(db, id) || {}).label || '');
  return [
    ...perLine.optionLines.map((line) => ({ ...line, bucket: 'options', label: titleOf(complementPaidSplitModel.findOptionsLabelById, line.optionId) })),
    ...perLine.customOptionLines.map((line) => ({ ...line, bucket: 'options', isCustom: true, label: line.title })),
    ...perLine.resourceLines.map((line) => ({ ...line, bucket: 'resources', label: titleOf(complementPaidSplitModel.findResourcesLabelById, line.resourceId) })),
  ];
}

// The solde's contribs add up to it: its tax is known (accountingModel `soldeCaptureMatches`).
function soldeFrozenTax(row, lines) {
  if (Number(row.balancePaid || 0) !== 1 || row.touristTaxSoldeContribTtc == null || row.accommodationSoldeContribTtc == null) return null;
  const captured = nz(row.accommodationSoldeContribTtc) + nz(row.touristTaxSoldeContribTtc) + lines.reduce((sum, line) => sum + nz(line.soldeContribTtc), 0);
  // One-sided, as accountingOutput `soldeCaptureMatches` (round 4 third pass, accounting-export-e1): a solde that grew after its payment keeps the tax it froze.
  if (cents(captured) - cents(row.balanceAmount) > RESIDUE_TOLERANCE_CENTS) return null;
  return cents(nz(row.touristTaxAcompteContribTtc) + nz(row.touristTaxSoldeContribTtc));
}

// Rule 19 — the tax the stay's collected entries hold above what it declares falls on the complement, net of what its refunds gave back and of what a
// zero-money entry settled (utils/touristTaxFall: ONE definition shared with the declaration).
function fallOf(db, row, collectedCents, nominalCents = null) {
  const reading = readingOf(db, row.id);
  if (reading) return fallCents(reading, collectedCents, nominalCents);
  const declared = nominalCents == null ? cents(row.touristTaxTotal) : booksOfDeclared(cents(row.touristTaxTotal), nominalCents, collectedCents);
  return Math.min(0, declared - collectedCents);
}

// What a zero-money entry already settled of a RISE of the tax (accounting rule 19, round 4 tourist-tax-e1): the complement does not carry it a second time.
function settledRiseCents(db, row) {
  const reading = readingOf(db, row.id);
  return reading ? reading.riseSettledCents : 0;
}

function complementTaxCents(db, row, lines, amountCents) {
  const total = cents(row.touristTaxTotal);
  // Round 4 tourist-tax-e3 — of the tax a paid solde captured, the books hold only the share of it that reached them (the caisse interne holds none).
  const share = soldeBooksShare(db, row);
  if (taxRidesTheComplement(db, row)) {
    const collected = cents(row.touristTaxAcompteContribTtc) + cents(row.touristTaxSoldeContribTtc);
    const rest = total - collected;
    return rest < 0 ? fallOf(db, row, soldeTaxOnBooksCents(collected, share), collected) : Math.min(Math.max(0, rest - settledRiseCents(db, row)), amountCents);
  }
  const frozen = soldeFrozenTax(row, lines);
  // The tax that fell below what the paid solde collected is a negative part: the complement books the fall on 46710000.
  const rest = frozen != null ? total - frozen : cents(row.touristTaxAddedGuestsAmount);
  if (rest < 0) return fallOf(db, row, soldeTaxOnBooksCents(frozen, share), frozen);
  return Math.min(frozen != null ? Math.max(0, rest - settledRiseCents(db, row)) : rest, amountCents);
}

// What each line is collected for here, in cents: its total less the share sold during the stay (the flat end-of-stay
// entry's), consumed per key in the order `splitByDestination` consumes it, so the lines add up to what sized the bucket
// (accounting-books-the-money-collected rule 16: a line moved or sold to the departure is never named by the complement).
function collectedNetByLine(perLine, lines) {
  const midStayLeft = { ...(perLine.midStayByKey || {}) };
  const net = new Map();
  for (const line of lines) {
    const total = Math.max(0, nz(line.totalPrice));
    const key = extraLineKey(line);
    const midStay = key ? Math.min(nz(midStayLeft[key]), total) : 0;
    if (midStay > 0) midStayLeft[key] = nz(midStayLeft[key]) - midStay;
    net.set(line, Math.max(0, cents(total - midStay)));
  }
  return net;
}

// What the entry reads per line when the contribs describe it: the forced lines whole (their share sold during the stay
// apart), the others' growth since the acompte and the solde, the accommodation's too.
function contribSplit(row, perLine, lines, revenueCents) {
  if (!perLine.hasContribs) return null;
  // The per-line reading is the catalogue's `gapParts`: the fiche and the e-mails itemise the arrival complement's gap with the same function.
  const parts = gapParts({
    lines,
    midStayByKey: perLine.midStayByKey,
    keyOf: extraLineKey,
    accommodation: { currentTtc: perLine.accommodationTtcCurrent, acompteContribTtc: row.accommodationAcompteContribTtc, soldeContribTtc: row.accommodationSoldeContribTtc },
  });
  const collected = parts.items.map(({ key, label, bucket, cents: amount }) => ({ key, label, bucket, cents: amount }));
  const accommodationCents = parts.accommodationCents;
  const linesCents = collected.reduce((sum, line) => sum + line.cents, 0);
  if (Math.abs(accommodationCents + linesCents - revenueCents) > RESIDUE_TOLERANCE_CENTS) return null;
  return { accommodationCents, collected };
}

// The stored-money path: the added guests' supplement and the lines forced here, pro rata of the revenue. Money with
// nothing to attach it to is what the accommodation gained when it did (a solde paid before its acompte), else a
// prestation (rule 10).
function storedSplit(row, perLine, lines, revenueCents) {
  const surcharge = cents(row.extraGuestComplementSurcharge);
  const options = cents(perLine.destinations.complementOptions);
  const resources = cents(perLine.destinations.complementResources);
  const base = surcharge + options + resources;
  if (base <= 0) {
    const accommodationGrowth = cents(Math.max(0, perLine.accommodationTtcCurrent - nz(row.accommodationAcompteContribTtc) - nz(row.accommodationSoldeContribTtc)));
    return accommodationGrowth >= revenueCents
      ? { accommodationCents: revenueCents, optionsCents: 0, resourcesCents: 0, collected: [] }
      : { accommodationCents: 0, optionsCents: revenueCents, resourcesCents: 0, collected: [] };
  }
  const optionsCents = Math.round((revenueCents * options) / base);
  const resourcesCents = Math.round((revenueCents * resources) / base);
  // Each bucket's money over its forced lines, the first taking the rounding: the split always names its lines.
  const netOf = collectedNetByLine(perLine, lines);
  const forcedOf = (bucket) => lines.filter((line) => line.bucket === bucket && Number(line.inComplement || 0) === 1
    && Number(line.offered || 0) !== 1 && netOf.get(line) > 0 && extraLineKey(line));
  const shareOut = (bucket, bucketCents) => {
    const forced = forcedOf(bucket);
    const weight = forced.reduce((sum, line) => sum + netOf.get(line), 0);
    const shares = forced.map((line) => ({ key: extraLineKey(line), label: String(line.label || ''), bucket, cents: weight > 0 ? Math.round((bucketCents * netOf.get(line)) / weight) : 0 }));
    if (shares.length) shares[0].cents += bucketCents - shares.reduce((sum, line) => sum + line.cents, 0);
    return shares.filter((line) => line.cents > 0);
  };
  return {
    accommodationCents: revenueCents - optionsCents - resourcesCents,
    optionsCents,
    resourcesCents,
    collected: [...shareOut('options', optionsCents), ...shareOut('resources', resourcesCents)],
  };
}


// What the plan's installments book, per bucket, in cents: the split frozen when each was collected, the live one for the
// installments still to collect (they book pro rata of the plan base when they are).
function bookedByPlanCents(db, reservationId) {
  const booked = { accommodation: 0, options: 0, resources: 0, tax: 0 };
  for (const row of complementPaidSplitModel.listReservationInstallmentsByReservationId(db, Number(reservationId))) {
    const split = (Number(row.paid) === 1 && parsePaidSplit(row.paidSplit)) || computeInstallmentPaidSplit(db, row.id);
    if (!split) continue;
    booked.tax += Number(split.taxCents || 0);
    booked.accommodation += Number(split.accommodationCents || 0);
    booked.options += Number(split.optionsCents || 0);
    booked.resources += Number(split.resourcesCents || 0);
  }
  return booked;
}

// specs/payments/direct-installments.md rules 61, 63 — what the plan's installments do not cover (the closed plan's rest, or the rise of
// an open plan whose installments are all paid) is booked on the buckets the installments have NOT booked yet: the plan base of each
// bucket less what its installments book. A dinner added after the plan was paid is booked on the dinner, not pro rata of the base
// (the installments are frozen at what they collected); with nothing left to name, pro rata of the base.
function planRestSplit(db, row, lines, amountCents, taxCents, perLine) {
  const none = { cents: 0, taxCents: 0, accommodationCents: 0, optionsCents: 0, resourcesCents: 0, lines: [] };
  if (!(Number(row.installmentsTarget) > 0)) return none;
  const forcedCents = cents(perLine.destinations.complementOptions) + cents(perLine.destinations.complementResources) + cents(row.extraGuestComplementSurcharge);
  const room = Math.max(0, amountCents - taxCents - forcedCents);
  const restCents = cents(planShortfall(row, room / 100));
  if (restCents <= 0) return none;
  const planBase = planBaseCents(db, row);
  const booked = bookedByPlanCents(db, row.id);
  // Rule 11 (specs/sas/arrival-complement-gap-lines.md) — the tax the plan carries and its installments did not book falls on the rest first.
  const planTaxCents = taxRidesTheComplement(db, row) ? 0 : Math.max(0, cents(row.touristTaxTotal) - cents(row.touristTaxAddedGuestsAmount));
  const restTaxCents = Math.min(restCents, Math.max(0, planTaxCents - booked.tax));
  const stayRestCents = restCents - restTaxCents;
  const gap = {
    accommodation: Math.max(0, planBase.accommodation - booked.accommodation),
    options: Math.max(0, planBase.options - booked.options),
    resources: Math.max(0, planBase.resources - booked.resources),
  };
  const gapTotal = gap.accommodation + gap.options + gap.resources;
  const base = gapTotal > 0 ? gap : planBase;
  const baseTotal = base.accommodation + base.options + base.resources;
  if (baseTotal <= 0) return none;
  const optionsCents = Math.round((stayRestCents * base.options) / baseTotal);
  const resourcesCents = Math.round((stayRestCents * base.resources) / baseTotal);
  const netOf = collectedNetByLine(perLine, lines);
  const shareOut = (bucket, bucketCents) => {
    const named = lines.filter((line) => line.bucket === bucket && Number(line.inComplement || 0) !== 1
      && Number(line.offered || 0) !== 1 && netOf.get(line) > 0 && extraLineKey(line));
    const weight = named.reduce((sum, line) => sum + netOf.get(line), 0);
    const shares = named.map((line) => ({ key: extraLineKey(line), label: String(line.label || ''), bucket, cents: Math.round((bucketCents * netOf.get(line)) / weight) }));
    if (shares.length) shares[0].cents += bucketCents - shares.reduce((sum, line) => sum + line.cents, 0);
    return shares.filter((line) => line.cents > 0);
  };
  const optionLines = shareOut('options', optionsCents);
  const resourceLines = shareOut('resources', resourcesCents);
  // A bucket with no line to name stays on the accommodation: the split always names what it books on the options and resources.
  const named = (list) => list.reduce((sum, line) => sum + line.cents, 0);
  const options = named(optionLines);
  const resources = named(resourceLines);
  return { cents: restCents, taxCents: restTaxCents, accommodationCents: stayRestCents - options - resources, optionsCents: options, resourcesCents: resources, lines: [...optionLines, ...resourceLines] };
}

function mergeLines(first, second) {
  const byKey = new Map();
  for (const line of [...first, ...second]) {
    const held = byKey.get(line.key);
    if (held) held.cents += line.cents; else byKey.set(line.key, { ...line });
  }
  return [...byKey.values()];
}

function computeComplementPaidSplit(db, reservationId) {
  const row = complementPaidSplitModel.findReservationsById(db, Number(reservationId));
  if (!row) return null;
  const amountCents = cents(row.complementAmount);
  if (amountCents <= 0 || parseComplementAllocation(row.complementAllocation)) return null;
  const perLine = buildPerLineData(db, row);
  const lines = allLines(db, perLine);
  const taxCents = complementTaxCents(db, row, lines, amountCents);
  const planRest = planRestSplit(db, row, lines, amountCents, taxCents, perLine);
  const revenueCents = amountCents - taxCents - planRest.cents;
  const fromContribs = planRest.cents > 0 ? null : contribSplit(row, perLine, lines, revenueCents);
  let own;
  if (fromContribs) {
    const inBucket = (bucket) => fromContribs.collected.filter((line) => line.bucket === bucket).reduce((sum, line) => sum + line.cents, 0);
    const optionsCents = inBucket('options');
    const resourcesCents = inBucket('resources');
    // The rounding cents the export would put on its last credit: on the accommodation, the largest.
    own = { accommodationCents: revenueCents - optionsCents - resourcesCents, optionsCents, resourcesCents, lines: fromContribs.collected };
  } else {
    const stored = storedSplit(row, perLine, lines, revenueCents);
    own = { accommodationCents: stored.accommodationCents, optionsCents: stored.optionsCents, resourcesCents: stored.resourcesCents, lines: stored.collected };
  }
  return {
    taxCents: taxCents + planRest.taxCents,
    accommodationCents: own.accommodationCents + planRest.accommodationCents,
    optionsCents: own.optionsCents + planRest.optionsCents,
    resourcesCents: own.resourcesCents + planRest.resourcesCents,
    lines: mergeLines(own.lines, planRest.lines),
  };
}

const hasColumn = (db) => {
  try {
    return complementPaidSplitModel.pragmaTableInfo(db).some((column) => column.name === 'complementPaidSplit');
  } catch {
    return false;
  }
};

/**
 * Called at every flip of `complementPaid` to 1, in its transaction, once the flip is written. A complement already
 * stamped keeps its split (a switch between the books and the caisse interne moves no money). The clear is the trigger of
 * schema.sql, whatever the path that un-ticks it.
 */
function stampComplementPaidSplit(db, reservationId) {
  if (!hasColumn(db)) return;
  const row = complementPaidSplitModel.findReservationsComplementPaidComplementPaidSplitById(db, Number(reservationId));
  if (!row || Number(row.complementPaid || 0) !== 1 || row.complementPaidSplit) return;
  const split = computeComplementPaidSplit(db, reservationId);
  if (split) complementPaidSplitModel.updateReservationsComplementPaidSplit(db, JSON.stringify(split), Number(reservationId));
}

/**
 * The stored split, when it still describes the complement. An amount the operator adjusted since no longer adds up:
 * it is then not read.
 */
function readComplementPaidSplit(row) {
  if (!row || !row.complementPaidSplit) return null;
  let split;
  try { split = JSON.parse(row.complementPaidSplit); } catch { return null; }
  const keys = ['taxCents', 'accommodationCents', 'optionsCents', 'resourcesCents'];
  if (!split || !keys.every((key) => Number.isInteger(split[key]))) return null;
  if (keys.reduce((sum, key) => sum + split[key], 0) !== cents(row.complementAmount)) return null;
  return split;
}

/**
 * Whether the solde's captured contribs describe it as stored (their sum is the encaissement): only then is the tax it froze a figure the books can be
 * settled against (a solde reduced after payment, accounting rule 11, has none).
 */
/** What the paid solde's contribs add up to, in cents (accommodation, tax and lines), or null when it was never captured. */
function soldeCapturedCents(db, row) {
  if (Number(row.balancePaid || 0) !== 1 || row.touristTaxSoldeContribTtc == null || row.accommodationSoldeContribTtc == null) return null;
  const lines = allLines(db, buildPerLineData(db, row));
  return cents(nz(row.accommodationSoldeContribTtc) + nz(row.touristTaxSoldeContribTtc) + lines.reduce((sum, line) => sum + nz(line.soldeContribTtc), 0));
}

function soldeCaptureTrusted(db, row) {
  return soldeFrozenTax(row, allLines(db, buildPerLineData(db, row))) != null;
}

module.exports = { allLines, computeComplementPaidSplit, stampComplementPaidSplit, readComplementPaidSplit, soldeCaptureTrusted, soldeCapturedCents };
