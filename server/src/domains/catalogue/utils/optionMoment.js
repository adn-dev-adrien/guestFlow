/**
 * The price of an option by moment — Journée / Soirée × Semaine / Week-end (specs/options/option-day-evening-prices.md rules 1-2, 5-7).
 * Pure but for the clock, read through the catalogue port (`ports/momentClockProvider.js`).
 *
 * A moment is `{ band: 'day' | 'evening', period: 'week' | 'weekend' }`. An option with the switch on stores four prices
 * (`momentPrices`); its `price` column keeps the Journée · Semaine one, so everything that reads the plain price reads the rule-7 fallback.
 */
const { momentAt } = require('../ports/momentClockProvider');

const CELLS = Object.freeze(['weekDay', 'weekEvening', 'weekendDay', 'weekendEvening']);
const FALLBACK_MOMENT = Object.freeze({ band: 'day', period: 'week' });
// The price types that have one moment to read (rule 2); an option with a planning card is billed per occurrence, whatever its type but a percentage.
const MOMENT_PRICE_TYPES = Object.freeze(['per_stay', 'per_person']);

const cellOf = (moment) => `${moment && moment.period === 'weekend' ? 'weekend' : 'week'}${moment && moment.band === 'evening' ? 'Evening' : 'Day'}`;

const isOn = (row) => Boolean(row) && Number(row.momentPricing || 0) === 1;

/** The four prices of a row (a JSON text or an object), each a finite number ≥ 0, or null when it holds none. */
function parseMomentPrices(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const cell of CELLS) {
    const number = Number(value[cell]);
    if (value[cell] === null || value[cell] === undefined || value[cell] === '' || !Number.isFinite(number) || number < 0) return null;
    out[cell] = number;
  }
  return out;
}

/** Rule 2 — whether the switch may be on for this article: billed per unit or per person, or counted per occurrence of a planning card. */
function momentPricingAllowed(row) {
  if (!row || Number(row.isCancellationInsurance || 0) === 1) return false;
  const priceType = row.priceType || 'per_stay';
  if (priceType === 'percent_of_stay' || priceType === 'free') return false;
  return MOMENT_PRICE_TYPES.includes(priceType) || Boolean(row.showsPlanningCard);
}

/** The price of the row at a moment; the plain price when the switch is off (or the grid unreadable). A missing moment is Journée · Semaine. */
function momentPriceOf(row, moment = FALLBACK_MOMENT) {
  const prices = isOn(row) ? parseMomentPrices(row.momentPrices) : null;
  return prices ? prices[cellOf(moment || FALLBACK_MOMENT)] : Number(row && row.price || 0);
}

/** The moment of a dated occurrence on the clock of the row's resource; null when no clock answers (rule 7 then applies). */
function momentOfOccurrence(row, { date, time }) {
  if (!date) return null;
  // An occurrence with no time of its own is read at midday: its period is the day's, its band the day band.
  return momentAt({ resourceId: row && row.momentClockResourceId != null ? row.momentClockResourceId : null, date, time: time || '12:00' });
}

const MOMENT_LABELS = Object.freeze({
  weekDay: 'Journée · semaine', weekEvening: 'Soirée · semaine', weekendDay: 'Journée · week-end', weekendEvening: 'Soirée · week-end',
});
const momentLabel = (moment) => MOMENT_LABELS[cellOf(moment || FALLBACK_MOMENT)];

module.exports = {
  CELLS, FALLBACK_MOMENT, MOMENT_PRICE_TYPES, cellOf, parseMomentPrices, momentPricingAllowed, momentPriceOf, momentOfOccurrence, momentLabel, isOn,
};
