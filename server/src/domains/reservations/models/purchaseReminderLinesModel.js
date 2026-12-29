/**
 * The stays' option lines to buy between two days (specs/options/option-purchase-reminder.md rules 3, 4, 6).
 *
 * A line with moments is due on each day holding a moment not ticked « fait »; a line without any is due on the arrival day,
 * then every day of the stay until it is announced (a board ordered during the stay, rule 8): `logDate` keeps the arrival day it is logged under.
 * → `[{ source: 'stay', key: reservationId, optionId, quantity, date, logDate, client, place, url }]`, one per line and day.
 */

const { parseOccurrences } = require('./planningOptionCardsModel');

// The units the engine billed already count the people served, on the property the line belongs to: a day takes its share of them.
function quantityOf(row, momentsThatDay, moments) {
  const perPerson = String(row.priceType).startsWith('per_person');
  const billed = Number(row.billedUnits) || 0;
  if (!moments) return perPerson && billed > 0 ? billed : Number(row.quantity);
  if (!perPerson) return momentsThatDay;
  return billed > 0 ? Math.ceil((billed * momentsThatDay) / moments) : (Number(row.cardPersons) || row.party) * momentsThatDay;
}

function buildModel(database) {
  // A moment always falls inside its stay, so the stays touching the window hold every due line.
  const stmt = database.prepare(`
    SELECT ro.reservationId AS reservationId, ro.optionId AS optionId, ro.quantity AS quantity, ro.billedUnits AS billedUnits,
      ro.cardOccurrences AS cardOccurrences, ro.cardPersons AS cardPersons, o.priceType AS priceType,
      res.startDate AS startDate, res.icalOriginalSummary AS icalOriginalSummary,
      COALESCE(res.adults, 0) + COALESCE(res.teens, 0) + COALESCE(res.children, 0) AS party,
      TRIM(COALESCE(cli.firstName, '') || ' ' || COALESCE(cli.lastName, '')) AS clientName,
      COALESCE(prop.name, '') AS propertyName
    FROM reservation_options ro
    JOIN read_options o ON o.id = ro.optionId
    JOIN reservations res ON res.id = ro.reservationId
    LEFT JOIN read_clients cli ON cli.id = res.clientId
    LEFT JOIN read_properties prop ON prop.id = CASE WHEN ro.stayWide = 1 THEN res.propertyId ELSE COALESCE(ro.propertyId, res.propertyId) END
    WHERE o.purchaseReminder = 1
      AND res.kind = 'reservation' AND res.cancelledAt IS NULL
      AND res.startDate <= ? AND res.endDate >= ?
  `);

  function dueLines({ from, to }) {
    return stmt.all(to, from).flatMap((row) => {
      const line = {
        source: 'stay',
        key: row.reservationId,
        optionId: row.optionId,
        client: row.clientName || String(row.icalOriginalSummary || '').trim() || `Réservation #${row.reservationId}`,
        place: row.propertyName,
        url: `/reservations/${row.reservationId}`,
      };
      const moments = parseOccurrences(row.cardOccurrences);
      if (!moments.length) {
        const logDate = String(row.startDate).slice(0, 10);
        return [{ ...line, date: logDate < from ? from : logDate, logDate, quantity: quantityOf(row, 0, 0) }];
      }
      const dates = moments.filter((m) => !m.done).map((m) => m.date);
      return [...new Set(dates)]
        .filter((date) => date >= from && date <= to)
        .map((date) => ({ ...line, date, logDate: date, quantity: quantityOf(row, dates.filter((d) => d === date).length, moments.length) }));
    });
  }

  return { dueLines };
}

module.exports = { buildModel };
