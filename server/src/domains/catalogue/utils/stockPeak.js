/**
 * What a shared stock has out on a range (specs/tech/reservations-backend-mvc.md rule 21): the peak of one night, never the
 * sum of every stay touching the range, or two stays that never meet would hold it twice. The one reading of the cots
 * and of the per-stay resources, for the save, the fiche's hint, the conversion and « Rétablir ».
 */

const stockPeakModel = require('../models/stockPeakModel');

/**
 * @param {Array<{startDate: string, endDate: string, count: number}>} rows  stays holding the stock
 * @returns {number} the most held on one night of [startDate, endDate)
 */
function peakPerNight(rows, startDate, endDate) {
  const inRange = rows.filter((row) => row.startDate < endDate && row.endDate > startDate);
  const heldOn = (night) => inRange.reduce(
    (sum, row) => (row.startDate <= night && row.endDate > night ? sum + Number(row.count || 0) : sum),
    0,
  );
  // The total only rises on the range's first night or on an arrival.
  const nights = [startDate, ...inRange.map((row) => row.startDate).filter((night) => night > startDate)];
  return Math.max(...nights.map(heldOn));
}

function peakCotsHeld(database, args) {
  const { startDate, endDate } = args;
  return peakPerNight(stockPeakModel.cotsHeldRows(database, args), startDate, endDate);
}

function peakResourceHeld(database, args) {
  const { startDate, endDate } = args;
  return peakPerNight(stockPeakModel.resourceHeldRows(database, args), startDate, endDate);
}

const cotsRefusal = (available) => `Lits bébé indisponibles: ${Math.max(0, available)} restant(s) pour cette période.`;
const resourceRefusal = (name, available) => `Ressource '${name}' indisponible: ${Math.max(0, available)} restant(s) pour cette période.`;

module.exports = { peakPerNight, peakCotsHeld, peakResourceHeld, cotsRefusal, resourceRefusal };
