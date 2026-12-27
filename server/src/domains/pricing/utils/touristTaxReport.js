// specs/tourist-tax/tourist-tax-report-v2.md rules 6-14 — the tourist-tax report's shaping, pure: the declaration rows the
// extraction already computed (one amount per stay, never a second computation), the stays a platform remits
// itself, the declaration filter, the « Par nuit » register and the totals of the sticky bar. Every sum runs in
// cents, so the register and the list add up to the same totals to the cent.

const { addDays } = require('../../../shared/dateDays');
const { localIsoDate } = require('../../../shared/localDate');
const { personNights } = require('./pricing/touristTax');

const DECLARATION_FILTERS = ['all', 'todo', 'done'];

const { toCents: cents } = require('../../../shared/money');
const { fromCentsStrict: euros } = require('../../../shared/money');
const count = (value) => Math.max(0, Math.round(Number(value || 0)));

/**
 * Rule 30 — the day a tick was made, in the server's day (Europe/Paris): the stamp is SQLite's UTC `datetime('now')`,
 * so a tick between midnight and 1-2 a.m. would otherwise read the day before.
 */
function declaredOnOf(stamp) {
  if (!stamp) return null;
  const text = String(stamp).trim();
  const utc = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text.replace(' ', 'T') : `${text.replace(' ', 'T')}Z`);
  return Number.isNaN(utc.getTime()) ? text.slice(0, 10) : localIsoDate(utc);
}

/** `total` split into `parts` whole shares, the remainder on the first ones: Σ shares === total. */
function distribute(total, parts) {
  if (parts <= 0) return [];
  const base = Math.floor(total / parts);
  const rest = total - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i < rest ? 1 : 0));
}

/**
 * Rule 7 — one row of ours: the extraction's row as it stands (amount, nights, adults, refunded nights, tick),
 * plus the persons it exempts. Taxed = the adults the row declares; exempt = the minors on the stay (children
 * and teens, as the row already counts them, and babies), never on a row of added guests (only adults are added) nor on a stay row declared for its added guests alone (`addedOnly`:
 * the platform's row carries the minors and babies it sold).
 */
function ourStayRow(row, { babies = 0, platformLabel = '' } = {}) {
  const added = Boolean(row.addedGuestsRow);
  const nightsCount = count(row.nightsCount);
  const taxedPersons = count(row.adults);
  const exemptPersons = added || row.addedOnly ? 0 : count(row.children) + count(babies);
  return {
    key: added ? `${row.reservationId}-added` : String(row.reservationId),
    reservationId: row.reservationId,
    propertyId: row.propertyId,
    propertyName: row.propertyName,
    reservationName: row.reservationName,
    platformLabel,
    startDate: row.startDate,
    endDate: row.endDate,
    remittedBy: 'us',
    addedGuestsRow: added,
    ...(row.addedOnly ? { addedOnly: true } : {}),
    noGuestAdded: Boolean(row.noGuestAdded),
    nightsCount,
    persons: taxedPersons + exemptPersons,
    taxedPersons,
    exemptPersons,
    taxedPersonNights: count(row.adultNights),
    exemptPersonNights: personNights(exemptPersons, nightsCount),
    taxAmount: euros(cents(row.taxAmount)),
    refundedTaxNights: count(row.refundedTaxNights),
    refundedTaxAmount: euros(cents(row.refundedTaxAmount)),
    touristTaxDeclaredAt: row.touristTaxDeclaredAt || null,
    touristTaxDeclaredOn: declaredOnOf(row.touristTaxDeclaredAt),
    declared: Boolean(row.touristTaxDeclaredAt),
    declarable: Boolean(row.declarable),
    // Rule 16 — what the commune's percentage form asks for, as the extraction row carries it.
    nightPricePerOccupantHt: row.nightPricePerOccupantHt == null ? null : euros(cents(row.nightPricePerOccupantHt)),
    accommodationAmount: euros(cents(row.accommodationAmount)),
    // specs/tourist-tax/tourist-tax-list-readable-columns.md rule 5 — what the stay's nights cost, HT, without options nor supplement; none on a row of added guests.
    stayAmount: row.stayAmount == null ? null : euros(cents(row.stayAmount)),
  };
}

/** Rule 6 — a stay whose tax its platform remits to the commune itself: shown apart, never in what we remit. */
function platformStayRow(row) {
  const nightsCount = count(row.nightsCount);
  const taxedPersons = count(row.adults);
  const exemptPersons = count(row.children) + count(row.teens) + count(row.babies);
  return {
    key: `${row.reservationId}-platform`,
    reservationId: row.reservationId,
    propertyId: row.propertyId,
    propertyName: row.propertyName,
    reservationName: row.reservationName,
    platformLabel: row.platformLabel,
    startDate: row.startDate,
    endDate: row.endDate,
    remittedBy: 'platform',
    addedGuestsRow: false,
    noGuestAdded: false,
    nightsCount,
    persons: taxedPersons + exemptPersons,
    taxedPersons,
    exemptPersons,
    taxedPersonNights: personNights(taxedPersons, nightsCount),
    exemptPersonNights: personNights(exemptPersons, nightsCount),
    taxAmount: euros(cents(row.taxAmount)),
    refundedTaxNights: 0,
    refundedTaxAmount: 0,
    touristTaxDeclaredAt: null,
    touristTaxDeclaredOn: null,
    declared: false,
    declarable: false,
    nightPricePerOccupantHt: null,
    accommodationAmount: null,
    stayAmount: row.stayAmount == null ? null : euros(cents(row.stayAmount)),
  };
}

/**
 * specs/reservations/domain-privatization.md rules 19, 19bis — a stay split per property (`touristTaxSplitOf`) is listed as one row per
 * property: its people, its share of the stay's amount (in whole cents, the rounding remainder on the last row, so Σ rows === the stay's
 * amount) and its own « Déclaré ». `scaled` names the money fields spread over the rows.
 */
function scaleToShares(totalCents, parts) {
  const weight = (p) => Math.max(0, Number(p.share) || 0);
  const sum = parts.reduce((t, p) => t + weight(p), 0);
  let given = 0;
  return parts.map((p, i) => {
    const cents = i === parts.length - 1 ? totalCents - given
      : (sum > 0 ? Math.round(totalCents * (weight(p) / sum)) : 0);
    given += cents;
    return cents;
  });
}

/**
 * specs/reservations/domain-privatization.md rule 19bis (privatization-e1) — what a ticked property part changed since its tick: the part's share
 * of the tax as the tick kept it (`part.declared`, cents) against its share now. A part ticked before the figures were kept has no change to read.
 * The rise is a row of its own once COLLECTED — a complement (or the end-of-stay one) paid on or after the tick day, the test of
 * tourist-tax-declared-checkbox rule 11 — and « told » is what its own tick already told.
 * @returns {{ kept: boolean, changed: boolean, diffCents: number, collectedDay: string|null, toldCents: number, shownCents: number, declaredWhole: boolean, addedAt: string|null }}
 */
function splitChangeOf(part, stay = {}) {
  const kept = part && part.declaredAt && part.declared && Number.isFinite(Number(part.declared.shareCents)) ? part.declared : null;
  if (!kept) return { kept: false, changed: false, diffCents: 0, collectedDay: null, toldCents: 0, shownCents: 0, declaredWhole: false, addedAt: null };
  const diffCents = cents(part.share) - Number(kept.shareCents);
  const tickDay = String(part.declaredAt).slice(0, 10);
  const lastNight = addDays(String(stay.endDate).slice(0, 10), -1);
  const paidDay = (paid, date) => (Number(paid) === 1 ? String(date || lastNight).slice(0, 10) : null);
  const endOfStay = paidDay(stay.endOfStayComplementPaid, stay.endOfStayComplementPaidDate);
  const complement = paidDay(stay.complementPaid, stay.complementPaidDate);
  const collectedDay = endOfStay && endOfStay >= tickDay ? endOfStay : complement && complement >= tickDay ? complement : null;
  const toldCents = Math.max(0, Number(kept.told) || 0);
  const declaredWhole = diffCents > 0 && diffCents <= toldCents;
  return {
    kept: true,
    changed: diffCents !== 0,
    diffCents,
    collectedDay,
    toldCents,
    shownCents: declaredWhole ? diffCents : diffCents - toldCents,
    declaredWhole,
    addedAt: declaredWhole ? kept.addedAt || null : null,
  };
}

/** Rule 19bis — « Complément de taxe de séjour » of one property: the rise since its tick, collected since, as the row of its own the single fiche lists (rule 11). */
function splitComplementRow(part, stay, { nightsCount, declarable, reservationName }) {
  const change = splitChangeOf(part, stay);
  const row = ourStayRow({
    reservationId: stay.id,
    propertyId: part.propertyId,
    propertyName: part.propertyName,
    reservationName,
    startDate: stay.startDate,
    endDate: stay.endDate,
    addedGuestsRow: true,
    noGuestAdded: true,
    nightsCount,
    adults: 0,
    adultNights: 0,
    taxAmount: change.shownCents / 100,
    touristTaxDeclaredAt: change.addedAt,
    declarable,
    accommodationAmount: 0,
  });
  return { ...row, key: `${stay.id}-added-${part.propertyId}`, splitPropertyId: part.propertyId };
}

function splitRows(row, parts, { platform = false } = {}) {
  const amounts = scaleToShares(cents(row.taxAmount), parts);
  const refunds = scaleToShares(cents(row.refundedTaxAmount), parts);
  // The two accommodation amounts follow each logement's own price over the price of ALL the stay's logements, a blocked one included: its part stays out of the rows (tourist-tax-list-readable-columns rule 11).
  // A part with no price keeps the tax share.
  const priced = parts.every((p) => Number(p.price) > 0);
  const partsPrice = parts.reduce((t, p) => t + Number(p.price || 0), 0);
  const stayPrice = Number(parts[0] && parts[0].stayPrice) || partsPrice;
  const spread = (amount) => {
    if (amount == null) return parts.map(() => null);
    if (!priced) return scaleToShares(cents(amount), parts);
    const own = parts.map((p) => Math.round(cents(amount) * Number(p.price) / stayPrice));
    // No blocked logement: the rounding remainder lands on the last row, so Σ rows === the stay's amount.
    if (stayPrice <= partsPrice) own[own.length - 1] = cents(amount) - own.slice(0, -1).reduce((t, c) => t + c, 0);
    return own;
  };
  const accommodation = spread(row.accommodationAmount);
  const stayShares = spread(row.stayAmount);
  return parts.map((part, i) => {
    // Rule 19bis — a ticked part whose share moved since keeps what it declared: its figures, never the new ones.
    const keptFigures = !platform && part.declaredAt && part.declared && cents(part.share) !== Number(part.declared.shareCents) ? part.declared : null;
    const taxedPersons = keptFigures ? count(keptFigures.adults) : count(part.adults);
    const exemptPersons = keptFigures ? count(keptFigures.children) + count(keptFigures.babies) : count(part.children) + count(part.teens) + count(part.babies);
    const declaredAt = platform ? null : (part.declaredAt || null);
    return {
      ...row,
      key: `${row.key}-${part.propertyId}`,
      propertyId: part.propertyId,
      propertyName: part.propertyName,
      splitPropertyId: part.propertyId,
      persons: taxedPersons + exemptPersons,
      taxedPersons,
      exemptPersons,
      taxedPersonNights: personNights(taxedPersons, row.nightsCount),
      exemptPersonNights: personNights(exemptPersons, row.nightsCount),
      taxAmount: euros(keptFigures ? Number(keptFigures.shareCents) : amounts[i]),
      refundedTaxAmount: euros(refunds[i]),
      accommodationAmount: accommodation[i] == null ? null : euros(accommodation[i]),
      stayAmount: stayShares[i] == null ? null : euros(stayShares[i]),
      // One rate per property: the stay's single « night price per occupant » means nothing across them.
      nightPricePerOccupantHt: null,
      touristTaxDeclaredAt: declaredAt,
      touristTaxDeclaredOn: declaredOnOf(declaredAt),
      declared: Boolean(declaredAt),
    };
  });
}

const keepByDeclaration = (declaration) => (row) => (declaration === 'done' ? row.declared
  : declaration === 'todo' ? !row.declared : true);

function byStayOrder(a, b) {
  return String(a.startDate).localeCompare(String(b.startDate))
    || String(a.propertyName || '').localeCompare(String(b.propertyName || ''), 'fr')
    || String(a.reservationName || '').localeCompare(String(b.reservationName || ''), 'fr')
    || Number(a.reservationId) - Number(b.reservationId)
    || Number(a.addedGuestsRow) - Number(b.addedGuestsRow);
}

/**
 * Rules 9-10 — the register: one entry per occupied night of the rows listed, the first `nightsCount` nights of
 * each stay (the refunded ones are its last). Each row's amount and person-nights are spread over its nights in
 * whole cents and whole persons, so Σ register === the list's totals.
 */
function nightRegister(rows) {
  const byDate = new Map();
  for (const row of rows) {
    const n = row.nightsCount;
    if (n <= 0) continue;
    const amounts = distribute(cents(row.taxAmount), n);
    const taxed = distribute(row.taxedPersonNights, n);
    const exempt = distribute(row.exemptPersonNights, n);
    for (let i = 0; i < n; i += 1) {
      const date = addDays(String(row.startDate).slice(0, 10), i);
      if (!byDate.has(date)) byDate.set(date, { date, stays: new Set(), taxedPersons: 0, exemptPersons: 0, amountCents: 0 });
      const night = byDate.get(date);
      night.stays.add(row.reservationId);
      night.taxedPersons += taxed[i];
      night.exemptPersons += exempt[i];
      night.amountCents += amounts[i];
    }
  }
  return [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((night) => ({
      date: night.date,
      staysCount: night.stays.size,
      persons: night.taxedPersons + night.exemptPersons,
      taxedPersons: night.taxedPersons,
      exemptPersons: night.exemptPersons,
      taxAmount: euros(night.amountCents),
    }));
}

/** Rules 11-12 — the sticky bar, over the rows of ours listed and the platform stays of the same selection. */
function reportTotals(ours, platform) {
  const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
  // A row of added guests is the same stay and the same nights: a stay and its nights count once.
  const nightsByStay = new Map();
  for (const row of ours) if (!nightsByStay.has(row.reservationId) || !row.addedGuestsRow) nightsByStay.set(row.reservationId, row.nightsCount);
  const amountCents = sum(ours, (r) => cents(r.taxAmount));
  const declaredCents = sum(ours.filter((r) => r.declared), (r) => cents(r.taxAmount));
  const toDeclare = ours.filter((r) => !r.declared).length;
  return {
    staysCount: nightsByStay.size,
    rowsCount: ours.length,
    declaredRowsCount: ours.length - toDeclare,
    toDeclareRowsCount: toDeclare,
    persons: sum(ours, (r) => r.persons),
    taxedPersons: sum(ours, (r) => r.taxedPersons),
    exemptPersons: sum(ours, (r) => r.exemptPersons),
    nights: sum([...nightsByStay.values()], (n) => n),
    taxedPersonNights: sum(ours, (r) => r.taxedPersonNights),
    exemptPersonNights: sum(ours, (r) => r.exemptPersonNights),
    amount: euros(amountCents),
    declaredAmount: euros(declaredCents),
    remainingAmount: euros(amountCents - declaredCents),
    allDeclared: ours.length > 0 && toDeclare === 0,
    platformRemittedStaysCount: platform.length,
    platformRemittedAmount: euros(sum(platform, (r) => cents(r.taxAmount))),
  };
}

/**
 * Rule 56 — the totals of each logement of the selection, in logement order: the very `reportTotals` over that
 * logement's own rows, so the cards and the bar can never disagree, with the logement's id and name.
 */
function propertyTotals(ours, platform) {
  const ids = new Map();
  for (const row of [...ours, ...platform]) if (!ids.has(row.propertyId)) ids.set(row.propertyId, row.propertyName);
  return [...ids.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([propertyId, propertyName]) => ({
      propertyId,
      propertyName,
      ...reportTotals(ours.filter((r) => r.propertyId === propertyId), platform.filter((r) => r.propertyId === propertyId)),
      // specs/tourist-tax/tourist-tax-list-readable-columns.md rule 6 — « Hébergement HT » of the logement's total row, summed here so the
      // page adds nothing: our stays only, like every other figure of that row (a platform-remitted stay counts for nothing).
      stayAmount: euros(ours.filter((r) => r.propertyId === propertyId).reduce((total, r) => total + cents(r.stayAmount || 0), 0)),
      // Rule 7 — the percentage columns belong to the logement taxed on a percentage, not to every table of the page.
      percentageBase: ours.some((r) => r.propertyId === propertyId && r.nightPricePerOccupantHt != null),
      // What « Marquer {logement} déclaré » would tick: the rows of ours not declared yet that can be (the button's state).
      declarableRowsCount: ours.filter((r) => r.propertyId === propertyId && !r.declared && r.declarable).length,
    }));
}

/**
 * @param {{ ourRows: Array<object>, platformRows: Array<object>, declaration: 'all'|'todo'|'done' }} input
 *   `ourRows` already shaped by `ourStayRow`, `platformRows` by `platformStayRow`, both on the selection's logement.
 * @returns {{ stays: Array<object>, nights: Array<object>, totals: object }}
 */
function buildTouristTaxReport({ ourRows, platformRows, declaration = 'all' }) {
  const ours = ourRows.filter(keepByDeclaration(declaration)).sort(byStayOrder);
  const platform = [...platformRows].sort(byStayOrder);
  const stays = (declaration === 'all' ? [...ours, ...platform] : ours).sort(byStayOrder);
  // Rule 16 — the base columns are shown when a row of ours is taxed on a percentage of its price.
  const columns = { percentageBase: ours.some((r) => r.nightPricePerOccupantHt != null) };
  return { stays, nights: nightRegister(ours), totals: reportTotals(ours, platform), byProperty: propertyTotals(ours, platform), columns };
}

module.exports = {
  buildTouristTaxReport, ourStayRow, platformStayRow, nightRegister, reportTotals, propertyTotals, distribute, declaredOnOf, splitRows, splitChangeOf, splitComplementRow, DECLARATION_FILTERS,
};
