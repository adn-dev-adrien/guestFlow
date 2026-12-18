// specs/payments/reservation-payment-ledger.md rule 78 — the « Prix hébergement » fold: one line per night, then (stored mode) the extra-guest
// surcharge saved inside the accommodation, and the server's own total. Pure: no DB, no clock.
const { toCents, roundMoneyOrZero: round2 } = require('../../../shared/money');
const { eurosText, nightsText } = require('../../catalogue/utils/complementGapLines');

const weekdayOf = (date) => new Date(`${String(date).slice(0, 10)}T00:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', timeZone: 'UTC' });
const dayMonthOf = (date) => String(date).slice(0, 10).split('-').reverse().slice(0, 2).join('/');

/**
 * @param {object} p
 * @param {Array<{ date: string, nightNumber?: number, seasonLabel?: string, price: number }>} p.nights
 * @param {number|null} [p.shown]  the price « Prix hébergement » shows (stored: the saved accommodation; live: `accommodationAdjustedPrice`)
 * @param {{ count: number, unitCents: number }|null} [p.extraGuest]  `extraGuestFactsOf(...)`, stored mode only (the live card has its own row)
 * @returns {{ lines: Array<{ kind: string, label: string, detail?: string, amount: number }>, total: number }}
 */
function accommodationDetailOf({ nights, shown = null, extraGuest = null }) {
  const lines = (nights || []).map((night, index) => ({
    kind: 'night',
    label: ['Nuit ' + (night.nightNumber || index + 1), `${weekdayOf(night.date)} ${dayMonthOf(night.date)}`, night.seasonLabel].filter(Boolean).join(' · '),
    amount: round2(night.price),
  }));
  if (lines.length === 0) return { lines: [], total: 0 };
  const listedCents = () => lines.reduce((sum, line) => sum + toCents(line.amount), 0);
  const shownCents = shown == null ? listedCents() : toCents(shown);
  // The surcharge is named only when the tariff's own facts explain it, never inferred from a gap.
  const extraCents = extraGuest ? extraGuest.count * extraGuest.unitCents * lines.length : 0;
  if (extraCents > 0 && extraCents <= shownCents - listedCents()) {
    lines.push({
      kind: 'extraGuests',
      label: extraGuest.count > 1 ? 'Voyageurs supplémentaires' : 'Voyageur supplémentaire',
      detail: `${extraGuest.count} × ${eurosText(extraGuest.unitCents)} × ${nightsText(lines.length, 'fr')}`,
      amount: extraCents / 100,
    });
  }
  // A negotiated, platform or discounted price: the rest is its own line, so the total is always the price shown.
  const restCents = shownCents - listedCents();
  if (Math.abs(restCents) > 1) lines.push({ kind: 'adjustment', label: 'Ajustement du prix', amount: restCents / 100 });
  return { lines, total: shownCents / 100 };
}

module.exports = { accommodationDetailOf };
