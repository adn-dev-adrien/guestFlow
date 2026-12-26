/**
 * The stays a property holds without carrying their row — a privatization's non-lead properties
 * (specs/reservations/domain-privatization.md rule 12) — in the shape of `GET /api/reservations?view=occupancy`, so the fiche's conflict hint
 * and mini planning see them like any other stay of the property (the calendar reads the same holds). Only a held row carries `occupied`:
 * `false` = « Bloqué seulement », no cleaning window (rule 12bis).
 */

const { heldStays, EVER } = require('../../catalogue/utils/stayHolds');
const { todayIso, stayHasEnded } = require('../../../shared/localDate');
const { toOccupancyRow } = require('./upcomingArrivals');
const { getNightBlocksFromTimes } = require('./occupancy');
const heldOccupancyRowsModel = require('../models/heldOccupancyRowsModel');

function heldOccupancyRows(database, { propertyId, from, to }) {
  if (!propertyId) return [];
  const holderOf = heldOccupancyRowsModel.prepareSelectReservationsById(database);
  const today = todayIso();
  return heldStays({ propertyId, from: from || EVER.from, to: to || EVER.to })
    .filter((stay) => (!from || stay.endDate >= from) && (!to || stay.startDate <= to))
    .map((stay) => {
      const holder = holderOf.get(stay.id);
      if (!holder) return null;
      return {
        ...toOccupancyRow({ ...holder, ...stay, ...getNightBlocksFromTimes(stay.checkInTime, stay.checkOutTime), past: stayHasEnded({ ...stay, departureSasDoneAt: holder.departureSasDoneAt }, today) }),
        occupied: stay.occupied,
      };
    })
    .filter(Boolean);
}

module.exports = { heldOccupancyRows };
