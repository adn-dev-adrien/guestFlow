/**
 * What each property's iCal export last published, and what recently left it
 * (specs/platforms/lodgify-decommission.md §3 rule 7).
 *
 * Booking.com re-imports GuestFlow's feed on its own schedule, so for a few hours after a stay is
 * cancelled, moved or deleted, Booking still exports those dates as « CLOSED - Not available ». A
 * tombstone lets the Booking echo filter recognise that echo instead of turning it into a phantom
 * Booking reservation. Tombstones come from diffing the published ranges against a snapshot, so no
 * code path that removes or moves a reservation has to remember to write one.
 *
 * Each range and tombstone remembers the iCal source that owned its stay (rule 14) — NULL for a
 * hand-entered stay or a range shared by stays of different origins. A Booking source asks for the
 * tombstones of every OTHER owner: its own cancelled stay can come back re-booked, never as an echo.
 */
const db = require('../../../database');
const { effectiveRange, timeColumnsOf } = require('../../reservations/utils/occupancy');
const { heldStays, EVER } = require('../../catalogue/utils/stayHolds');

const TOMBSTONE_COVER_HOURS = 72;
const TOMBSTONE_PURGE_DAYS = 7;

function createModel(database) {
  const key = (r) => `${r.startDate}|${r.endDate}`;
  const listStays = database.prepare(`
    SELECT ${['startDate', 'endDate', 'sourceIcalSourceId', ...timeColumnsOf(database)].join(', ')}
    FROM read_reservations
    WHERE propertyId = ? AND kind = 'reservation' AND startDate IS NOT NULL AND endDate IS NOT NULL
  `);
  // The ranges the feed publishes are the nights each stay takes (early check-in / late check-out
  // included); a range held by stays of several origins has no single owner.
  const listPublished = (propertyId) => {
    const byRange = new Map();
    // specs/reservations/domain-privatization.md rule 9 — a held range is published, so it leaves a tombstone like a stay (an imported stay has no source: owner null).
    [...listStays.all(propertyId), ...heldStays({ propertyId, ...EVER })].forEach((stay) => {
      const range = effectiveRange(stay);
      const k = key(range);
      const owner = stay.sourceIcalSourceId ?? null;
      const known = byRange.get(k);
      if (!known) byRange.set(k, { ...range, owners: new Set([owner]) });
      else known.owners.add(owner);
    });
    return [...byRange.values()].map(({ owners, ...range }) => ({
      ...range,
      sourceIcalSourceId: owners.size === 1 ? [...owners][0] : null,
    }));
  };
  const listSnapshot = database.prepare('SELECT startDate, endDate, sourceIcalSourceId FROM ical_export_ranges WHERE propertyId = ?');
  const deleteSnapshot = database.prepare('DELETE FROM ical_export_ranges WHERE propertyId = ?');
  const insertSnapshot = database.prepare('INSERT OR IGNORE INTO ical_export_ranges (propertyId, startDate, endDate, sourceIcalSourceId) VALUES (?, ?, ?, ?)');
  const insertTombstone = database.prepare('INSERT INTO ical_export_tombstones (propertyId, startDate, endDate, sourceIcalSourceId) VALUES (?, ?, ?, ?)');
  const listTombstones = database.prepare(`
    SELECT startDate, endDate, removedAt, sourceIcalSourceId FROM ical_export_tombstones
    WHERE propertyId = ? AND datetime(removedAt) > datetime('now', ?)
      AND ifnull(sourceIcalSourceId, -1) != ifnull(?, -2)
  `);
  const purgeTombstones = database.prepare("DELETE FROM ical_export_tombstones WHERE datetime(removedAt) <= datetime('now', ?)");

  // Diff the property's published ranges against the last snapshot: every range that disappeared
  // becomes a tombstone, then the snapshot is replaced. Returns the number of tombstones written.
  const refresh = database.transaction((propertyId) => {
    const current = listPublished(propertyId);
    const currentKeys = new Set(current.map(key));
    const removed = listSnapshot.all(propertyId).filter((r) => !currentKeys.has(key(r)));
    removed.forEach((r) => insertTombstone.run(propertyId, r.startDate, r.endDate, r.sourceIcalSourceId ?? null));
    deleteSnapshot.run(propertyId);
    current.forEach((r) => insertSnapshot.run(propertyId, r.startDate, r.endDate, r.sourceIcalSourceId ?? null));
    return removed.length;
  });

  return {
    refresh,
    listActiveTombstones(propertyId, hours = TOMBSTONE_COVER_HOURS, { excludeSourceId = null } = {}) {
      return listTombstones.all(propertyId, `-${Number(hours)} hours`, excludeSourceId);
    },
    purge(days = TOMBSTONE_PURGE_DAYS) {
      return purgeTombstones.run(`-${Number(days)} days`).changes;
    },
  };
}

let defaultModel = null;
function getDefault() {
  if (!defaultModel) defaultModel = createModel(db);
  return defaultModel;
}

module.exports = {
  create: createModel,
  refresh: (propertyId) => getDefault().refresh(propertyId),
  listActiveTombstones: (propertyId, hours, options) => getDefault().listActiveTombstones(propertyId, hours, options),
  purge: (days) => getDefault().purge(days),
  TOMBSTONE_COVER_HOURS,
  TOMBSTONE_PURGE_DAYS,
};
