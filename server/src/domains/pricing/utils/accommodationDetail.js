// specs/payments/reservation-payment-ledger.md rule 78 — the « Prix hébergement » fold: one line per night, then (stored mode) the extra-guest
// surcharge saved inside the accommodation, and the server's own total. Pure: no DB, no clock.
const { toCents, roundMoneyOrZero: round2 } = require('../../../shared/money');
const { eurosText, nightsText } = require('../../catalogue/utils/complementGapLines');

const weekdayOf = (date) => new Date(`${String(date).slice(0, 10)}T00:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', timeZone: 'UTC' });
const dayMonthOf = (date) => String(date).slice(0, 10).split('-').reverse().slice(0, 2).join('/');

/**
 * @param {object} p
 * @param {Array<{ date: string, nightNumber?: number, seasonLabel?: string, price: number }>} p.nights
 * @param {number|null} [p.accommodation]  the price « Prix hébergement » shows, when it includes the extra-guest surcharge (stored mode); null in live mode
 * @param {{ count: number, unitCents: number }|null} [p.extraGuest]  `extraGuestFactsOf(...)`
 * @returns {{ lines: Array<{ kind: string, label: string, detail?: string, amount: number }>, total: number }}
 */
function accommodationDetailOf({ nights, accommodation = null, extraGuest = null }) {
  const lines = (nights || []).map((night, index) => ({
    kind: 'night',
    label: ['Nuit ' + (night.nightNumber || index + 1), `${weekdayOf(night.date)} ${dayMonthOf(night.date)}`, night.seasonLabel].filter(Boolean).join(' · '),
    amount: round2(night.price),
  }));
  const nightsSum = round2(lines.reduce((sum, line) => sum + line.amount, 0));
  const surcharge = accommodation == null ? 0 : round2(accommodation - nightsSum);
  if (lines.length > 0 && surcharge > 0.01) {
    const perGuestCents = extraGuest ? extraGuest.unitCents * lines.length : 0;
    const count = perGuestCents > 0 ? toCents(surcharge) / perGuestCents : 0;
    const exact = Number.isInteger(count) && count >= 1;
    lines.push({
      kind: 'extraGuests',
      label: exact && count > 1 ? 'Voyageurs supplémentaires' : 'Voyageur supplémentaire',
      ...(exact ? { detail: `${count} × ${eurosText(extraGuest.unitCents)} × ${nightsText(lines.length, 'fr')}` } : {}),
      amount: surcharge,
    });
  }
  return { lines, total: round2(lines.reduce((sum, line) => sum + line.amount, 0)) };
}

module.exports = { accommodationDetailOf };
