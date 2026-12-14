/**
 * What else uses a resource on a date, for the fiche save's conflict check
 * (specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 28 « and vice versa », fixed at the
 * 2026-10-27 spec review): the external bookings and the sessions of the OTHER stays. The same union the
 * hourly-resources plugin's occupancy model reads when an external booking is created; `resource_bookings`
 * and `resources.turnoverMinutes` exist only once that plugin is installed, hence the guards. The slots the live
 * plugins hold for another stay (`ctx.resourceHolds`, plugins-phase-1-sdk.md rule 47 — an order awaiting its card
 * payment) are occupied too, as the planning shows them.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseSessions(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let list;
  try { list = JSON.parse(raw); } catch { return []; }
  return Array.isArray(list) ? list.filter((s) => s && ISO_DATE.test(String(s.date || '').slice(0, 10))) : [];
}

// The live plugins' holds, read through the core's own collector.
const liveHolds = (query) => require('../../../plugins/sdk/coreServices').resourceHolds(query);

function buildModel(database, { holds = liveHolds, now = () => new Date() } = {}) {
  const hasTable = (name) => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  const hasColumn = (table, column) => {
    try { return database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column); }
    catch { return false; }
  };

  return {
    // `[{ start, end }]` of the external bookings and other stays' sessions of `resourceId` on `date`.
    // `excludeReservationId` is one id or a list: a stay coming back beside its keeper forgives both (calendar-property-parity rule 34).
    occupiedOn({ resourceId, date, excludeReservationId = null }) {
      const excluded = new Set([].concat(excludeReservationId).map((n) => Number(n) || 0).filter(Boolean));
      const out = [];
      if (hasTable('resource_bookings')) {
        const linked = hasColumn('resource_bookings', 'reservationId') ? 'reservationId' : 'NULL AS reservationId';
        database.prepare(`SELECT startTime, endTime, ${linked} FROM resource_bookings WHERE resourceId = ? AND date = ?`)
          .all(Number(resourceId), String(date))
          .filter((b) => !excluded.has(Number(b.reservationId || 0)))
          .forEach((b) => out.push({ start: b.startTime, end: b.endTime }));
      }
      if (hasColumn('reservation_resources', 'sessions')) {
        database.prepare(`
          SELECT rr.reservationId, rr.sessions FROM reservation_resources rr
            JOIN reservations res ON res.id = rr.reservationId
           WHERE rr.resourceId = ? AND res.kind = 'reservation'
             AND rr.sessions IS NOT NULL AND TRIM(rr.sessions) != ''
        `).all(Number(resourceId))
          .filter((row) => !excluded.has(Number(row.reservationId)))
          .forEach((row) => parseSessions(row.sessions)
            .filter((s) => String(s.date).slice(0, 10) === String(date))
            .forEach((s) => out.push({ start: s.start, end: s.end })));
      }
      // The hourly-resources plugin's own holds (a site visitor or a « Mon bain » recipient paying): no plugin declares them
      // through `resourceHolds`, so the fiche save reads them where they live (gift-voucher-campaigns rule 29, « including the fiche save »).
      if (hasTable('resource_booking_holds')) {
        database.prepare(`SELECT startTime, endTime FROM resource_booking_holds
          WHERE resourceId = ? AND date = ? AND releasedAt IS NULL AND expiresAt > ?`)
          .all(Number(resourceId), String(date), now().toISOString())
          .forEach((h) => out.push({ start: h.startTime, end: h.endTime }));
      }
      (holds({ resourceId: Number(resourceId), from: String(date), to: String(date) }) || [])
        .filter((h) => h && String(h.date || '').slice(0, 10) === String(date) && h.start && h.end)
        .filter((h) => !excluded.has(Number(h.reservationId || 0)))
        .forEach((h) => out.push({ start: h.start, end: h.end }));
      return out;
    },

    turnoverOf(resourceId) {
      if (!hasColumn('resources', 'turnoverMinutes')) return 0;
      const row = database.prepare('SELECT turnoverMinutes FROM resources WHERE id = ?').get(Number(resourceId));
      return Number(row && row.turnoverMinutes) || 0;
    },

    // The planning settings a new session of a scheduled hourly resource is judged on (utils/sessionPlacement.js); null for any other resource.
    placementSettings(resourceId) {
      if (!hasColumn('resources', 'showsPlanningCard')) return null;
      const row = database.prepare("SELECT openTime, closeTime, slotDuration, minimumUsageMinutes, turnoverMinutes, showsPlanningCard FROM resources WHERE id = ? AND priceType = 'per_hour'")
        .get(Number(resourceId));
      return row && Number(row.showsPlanningCard) === 1 ? row : null;
    },

    // The sessions this stay already has on the resource, as stored — those of every line that sold it (rule 85).
    storedSessions({ reservationId, resourceId }) {
      if (!reservationId || !hasColumn('reservation_resources', 'sessions')) return [];
      return database.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?')
        .all(Number(reservationId), Number(resourceId)).flatMap((row) => parseSessions(row.sessions));
    },
  };
}

const db = require('../../../database');
const defaultModel = buildModel(db);
defaultModel.buildModel = buildModel;

module.exports = defaultModel;
