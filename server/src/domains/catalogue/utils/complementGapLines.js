/**
 * The arrival complement's auto-gap, itemised (specs/sas/arrival-complement-gap-lines.md).
 *
 * When the acompte and the solde are paid and the stay total rises afterwards, the engine puts the difference in the arrival
 * complement. Each billed line holds what it covers (its acompte and solde contributions, frozen at payment); the gap of a
 * line is what it bills now less that. This module is the ONE reading of it: the books' frozen split at collection
 * (`complementPaidSplit.contribSplit`, rule 8: unchanged output) and every screen that itemises the complement (the engine's
 * live detail, the sale detail, the arrival SAS, the e-mails, the adjustment field) read the same parts.
 *
 *   gapParts({ lines, midStayByKey, keyOf, accommodation })  the per-line gap, in cents (the books' reading)
 *   gapBasis({ ... })                                         the parts plus the facts that name them (units, nights, tax rate)
 *   itemiseGap({ gapCents, basis })                           the display lines summing to the gap, or null when nothing can be said
 *   extraGuestFactsOf({ tariff, persons })                    the per-night extra-guest unit price a tariff snapshot carries
 *
 * Pure: no DB, no clock. Amounts of a line are euros as stored; every figure this module returns is in cents unless named `amount`
 * or `unitPrice` (euros, as the complement's other lines).
 */
const { toCents } = require('../../../shared/money');

// The cents the export absorbs on its last credit, and the gap a rounding may leave open.
const RESIDUE_TOLERANCE_CENTS = 2;

const GAP_TAX_LABEL = 'Complément de taxe de séjour';
const ARRIVAL_COMPLEMENT_LABEL = 'Complément d\'arrivée';
const EXTRA_GUEST_GAP_LABEL = 'Voyageur supplémentaire';
const GAP_KINDS = Object.freeze(['gapAccommodation', 'gapOption', 'gapResource', 'gapTax']);

const nz = (value) => (value == null ? 0 : Number(value));

/**
 * The gap of each line, in cents: what it bills now (net of the part sold during the stay) less what the acompte and the solde
 * contributed; a line forced to the complement is whole there. Offered lines and lines with no key (a tax, a stay-wide line) name nothing.
 * `lines` are `{ label, bucket, totalPrice, offered, inComplement, acompteContribTtc, soldeContribTtc, ... }`, `keyOf(line)` is the
 * mid-stay key (`extraLineKey`), consumed in order so two lines sharing a key split the part sold during the stay.
 * `accommodation` is `{ currentTtc, acompteContribTtc, soldeContribTtc }`.
 * @returns {{ accommodationCents: number, items: Array<{ key: string, label: string, bucket: string, cents: number, forced: boolean, unitPrice: (number|null) }> }}
 */
function gapParts({ lines, midStayByKey, keyOf, accommodation, refundedBack = null }) {
  const midStayLeft = { ...(midStayByKey || {}) };
  // Loop dec3 tourist-tax-1 — what a refund on the trop-perçu gave back of a poste is no longer held by the acompte and the solde: it leaves their contribs.
  const refundLeft = { options: nz(refundedBack && refundedBack.options), resources: nz(refundedBack && refundedBack.resources) };
  const items = [];
  for (const line of lines) {
    if (Number(line.offered || 0) === 1) continue;
    const key = keyOf(line);
    if (!key) continue;
    const total = nz(line.totalPrice);
    const midStay = Math.min(nz(midStayLeft[key]), Math.max(0, total));
    if (midStay > 0) midStayLeft[key] = nz(midStayLeft[key]) - midStay;
    const net = Math.max(0, total - midStay);
    const forced = Number(line.inComplement || 0) === 1;
    const contrib = nz(line.acompteContribTtc) + nz(line.soldeContribTtc);
    const given = forced || !(refundLeft[line.bucket] > 0) ? 0 : Math.min(refundLeft[line.bucket], contrib);
    if (given > 0) refundLeft[line.bucket] -= given;
    const amount = toCents(forced ? net : Math.max(0, net - (contrib - given)));
    if (amount > 0) items.push({ key, label: String(line.label || ''), bucket: line.bucket, cents: amount, forced, unitPrice: line.unitPrice == null ? null : Number(line.unitPrice) });
  }
  const accommodationCents = toCents(Math.max(0, nz(accommodation.currentTtc) - Math.max(0, nz(accommodation.acompteContribTtc) + nz(accommodation.soldeContribTtc) - nz(refundedBack && refundedBack.accommodation))));
  return { accommodationCents, items };
}

/**
 * What a tariff snapshot (`reservations.tariffSnapshot`, or the quote's own figures) says of the extra guests, when it can name them
 * « k × unit × nights »: a per-night unit price, no tiers, one price over the nights. `persons` is the party. Null otherwise.
 * @returns {{ count: number, unitCents: number } | null}
 */
function extraGuestFactsOf({ tariff, persons }) {
  if (!tariff || tariff.extraGuestPriceUnit !== 'per_night') return null;
  if (Array.isArray(tariff.extraGuestTiers) && tariff.extraGuestTiers.length > 0) return null;
  let unit = Number(tariff.extraGuestPrice);
  const nightly = tariff.extraGuestNights && typeof tariff.extraGuestNights === 'object' ? Object.values(tariff.extraGuestNights) : [];
  if (nightly.length) {
    const units = new Set(nightly.map((night) => Number(night && night.unit)));
    if (units.size !== 1 || !([...units][0] > 0)) return null;
    [unit] = [...units];
  }
  const count = Math.max(0, Number(persons || 0) - Math.max(0, Number(tariff.includedGuests || 0)));
  const unitCents = toCents(unit);
  return count > 0 && unitCents > 0 ? { count, unitCents } : null;
}

/**
 * The basis `itemiseGap` reads: the per-line parts and what names them.
 *   tax          `{ currentCents, contribCents, rateCents }` — the tax kept in the plan (not the complement's own), what the acompte and the
 *                solde collected of it, the rate per adult and night; null when the stay has no such tax
 *   extraGuest   `extraGuestFactsOf(...)`
 *   nights       the stay's nights
 *   hasContribs  whether anything was captured at payment: without it no line has a gap to name
 */
function gapBasis({ lines, midStayByKey, keyOf, accommodation, tax = null, extraGuest = null, nights = 0, hasContribs = false, refundedBack = null }) {
  return {
    hasContribs: Boolean(hasContribs),
    parts: gapParts({ lines, midStayByKey, keyOf, accommodation, refundedBack }),
    tax: tax && tax.currentCents > 0 ? { currentCents: tax.currentCents, contribCents: Math.max(0, tax.contribCents - toCents(nz(refundedBack && refundedBack.touristTax))), rateCents: tax.rateCents } : null,
    extraGuest,
    nights: Math.max(0, Number(nights || 0)),
  };
}

function eurosText(cents, lang = 'fr') {
  const whole = cents % 100 === 0;
  const text = whole ? String(cents / 100) : (cents / 100).toFixed(2);
  return `${lang === 'en' ? text : text.replace('.', ',')} €`;
}

const nightsText = (nights, lang) => (lang === 'en' ? `${nights} night${nights > 1 ? 's' : ''}` : `${nights} nuit${nights > 1 ? 's' : ''}`);

function accommodationLine(cents, basis) {
  const { extraGuest, nights } = basis;
  if (extraGuest && nights > 0) {
    const perGuest = extraGuest.unitCents * nights;
    const count = cents / perGuest;
    if (Number.isInteger(count) && count >= 1 && count <= extraGuest.count) {
      const text = (lang) => `${count} × ${eurosText(extraGuest.unitCents, lang)} × ${nightsText(nights, lang)}`;
      return {
        kind: 'gapAccommodation', key: 'gap:accommodation', label: EXTRA_GUEST_GAP_LABEL, labelEn: 'Additional guest', detail: text('fr'), detailEn: text('en'),
        qty: count, unitPrice: perGuest / 100, amount: cents / 100, bucket: 'accommodation',
      };
    }
  }
  return {
    kind: 'gapAccommodation', key: 'gap:accommodation', label: 'Hébergement', labelEn: 'Accommodation', detail: 'écart avec le solde réglé', detailEn: 'difference with the balance paid',
    qty: 1, unitPrice: cents / 100, amount: cents / 100, bucket: 'accommodation',
  };
}

function lineOfItem(item) {
  const unitCents = toCents(item.unitPrice);
  const units = unitCents > 0 ? item.cents / unitCents : 0;
  const exact = Number.isInteger(units) && units >= 1;
  const resource = item.bucket === 'resources';
  return {
    kind: resource ? 'gapResource' : 'gapOption', key: `gap:${item.key}`, label: item.label,
    ...(exact ? { detail: `${units} × ${eurosText(unitCents)}`, detailEn: `${units} × ${eurosText(unitCents, 'en')}` } : {}),
    qty: exact ? units : 1, unitPrice: exact ? unitCents / 100 : item.cents / 100, amount: item.cents / 100, bucket: item.bucket,
  };
}

function taxLine(cents, basis) {
  const { rateCents } = basis.tax;
  const perAdult = rateCents > 0 && basis.nights > 0 ? rateCents * basis.nights : 0;
  const adults = perAdult > 0 ? cents / perAdult : 0;
  const exact = Number.isInteger(adults) && adults >= 1;
  return {
    kind: 'gapTax', key: 'gap:tax', label: GAP_TAX_LABEL, labelEn: 'Tourist tax supplement',
    ...(exact ? {
      detail: `${eurosText(rateCents)} × ${adults} adulte${adults > 1 ? 's' : ''} × ${nightsText(basis.nights, 'fr')}`,
      detailEn: `${eurosText(rateCents, 'en')} × ${adults} adult${adults > 1 ? 's' : ''} × ${nightsText(basis.nights, 'en')}`,
    } : {}),
    qty: 1, unitPrice: cents / 100, amount: cents / 100, bucket: 'tax',
  };
}

const PLAN_TAX_LABEL = 'Taxe de séjour';

// How a line's money is booked, when it is not wholly the accommodation's: the tax poste takes `taxCents` of it.
function bookedAs(amountCents, taxCents) {
  if (taxCents <= 0) return {};
  if (taxCents >= amountCents) return { bucket: 'tax' };
  return { postes: { tax: taxCents / 100, accommodation: (amountCents - taxCents) / 100 } };
}

/**
 * The closed installment plan's rest at the arrival, as the guest does the arithmetic (specs/sas/arrival-complement-gap-lines.md rules 11-12).
 * Of the rest R, the part the stay's price does not explain — the plan's tax less what the installments collected beyond the stay — reads
 * « Taxe de séjour » (« 1,20 € × 7 adultes × 3 nuits » when it divides exactly); the remainder keeps « Reste de l'échéancier ». What the BOOKS
 * do with it is another figure: the tax the installments did not book (`planTaxCents − bookedTaxCents`, rule 11), carried on each line as its
 * `bucket` (or `postes` when one line is booked on both). The two agree for a plan collected stay first, tax last.
 *   restCents       R
 *   planTaxCents    the tax the plan carries (the tax less what the complement holds itself)
 *   stayCents       what the plan asks for the stay, tax apart
 *   paidCents       what the plan collected so far
 *   bookedTaxCents  the tax its installments book (frozen when collected), or null when unknown: the books then follow the label
 *   rateCents, nights   the tax per adult and night, the stay's nights
 * @returns {{ taxLine: (object | null), restCents: number, restBooks: object }}
 */
function planRestLines({ restCents, planTaxCents, stayCents, paidCents, bookedTaxCents = null, rateCents = 0, nights = 0 }) {
  const none = { taxLine: null, restCents, restBooks: {} };
  if (!(restCents > 0) || !(planTaxCents > 0)) return none;
  const labelCents = Math.min(restCents, Math.max(0, planTaxCents - Math.max(0, paidCents - stayCents)));
  if (labelCents <= 0) return none;
  const booksTax = bookedTaxCents == null ? labelCents : Math.min(restCents, Math.max(0, planTaxCents - bookedTaxCents));
  const onLabel = Math.min(booksTax, labelCents);
  const perAdult = rateCents > 0 && nights > 0 ? rateCents * nights : 0;
  const adults = perAdult > 0 ? labelCents / perAdult : 0;
  const exact = Number.isInteger(adults) && adults >= 1;
  const taxBooks = bookedAs(labelCents, onLabel);
  const taxLine = {
    kind: 'planTax', key: 'gap:planTax', label: PLAN_TAX_LABEL, labelEn: 'Tourist tax',
    ...(exact ? {
      detail: `${eurosText(rateCents)} × ${adults} adulte${adults > 1 ? 's' : ''} × ${nightsText(nights, 'fr')}`,
      detailEn: `${eurosText(rateCents, 'en')} × ${adults} adult${adults > 1 ? 's' : ''} × ${nightsText(nights, 'en')}`,
    } : {}),
    qty: 1, unitPrice: labelCents / 100, amount: labelCents / 100,
    ...(taxBooks.bucket || taxBooks.postes ? taxBooks : { bucket: 'accommodation' }),
  };
  return { taxLine, restCents: restCents - labelCents, restBooks: bookedAs(restCents - labelCents, booksTax - onLabel) };
}

/**
 * The lines that explain `gapCents` of the arrival complement, in euros, summing to it:
 *  - accommodation, then the options / resources / custom lines that rose, then the tourist tax of the plan that rose;
 *  - a gap the parts do not reach by more than 2 cents keeps a « Complément d'arrivée » line for the rest only (kind `remainder`);
 *  - parts above the gap (a fall elsewhere, a price edited down) say nothing: null, the caller keeps its single line;
 *  - within 2 cents either way the largest line takes the rounding.
 * Lines forced to the complement are not gap lines: the complement lists them by themselves.
 * @returns {Array<object> | null}
 */
function itemiseGap({ gapCents, basis }) {
  if (!basis || !basis.hasContribs || !(gapCents > 0)) return null;
  const lines = [];
  if (basis.parts.accommodationCents > 0) lines.push(accommodationLine(basis.parts.accommodationCents, basis));
  for (const item of basis.parts.items) if (!item.forced) lines.push(lineOfItem(item));
  const taxCents = basis.tax ? Math.max(0, basis.tax.currentCents - basis.tax.contribCents) : 0;
  if (taxCents > 0) lines.push(taxLine(taxCents, basis));
  if (!lines.length) return null;
  const listed = lines.reduce((sum, line) => sum + toCents(line.amount), 0);
  const rest = gapCents - listed;
  if (rest < -RESIDUE_TOLERANCE_CENTS) return null;
  if (rest > RESIDUE_TOLERANCE_CENTS) {
    lines.push({ kind: 'remainder', key: 'gap:remainder', label: ARRIVAL_COMPLEMENT_LABEL, qty: 1, unitPrice: rest / 100, amount: rest / 100, bucket: 'accommodation' });
  } else if (rest !== 0) {
    const largest = lines.reduce((best, line) => (toCents(line.amount) > toCents(best.amount) ? line : best), lines[0]);
    // The units no longer divide the amount exactly: the line keeps its label and drops the arithmetic it can no longer show.
    largest.amount = (toCents(largest.amount) + rest) / 100;
    delete largest.detail;
    delete largest.detailEn;
    largest.qty = 1;
    largest.unitPrice = largest.amount;
  }
  return lines;
}

module.exports = { planRestLines, ARRIVAL_COMPLEMENT_LABEL, EXTRA_GUEST_GAP_LABEL, GAP_KINDS, GAP_TAX_LABEL, RESIDUE_TOLERANCE_CENTS, eurosText, nightsText, extraGuestFactsOf, gapBasis, gapParts, itemiseGap };
