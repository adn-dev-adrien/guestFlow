/**
 * Calendar model — the one read both calendars share (specs/planning/calendar-property-parity.md rules 1-3).
 *
 * `listRange` answers « the all-logements calendar » when no logement is given and « the calendar of
 * one logement » when one is: the second is exactly the first restricted to that logement, so the
 * two can never disagree on which stays exist. Every `kind = 'reservation'` row is returned, whatever
 * its platform and whatever the state of that platform's iCal source (rule 2). The server also shapes
 * what a bar prints — label, platform name, colour, text colour, past flag — so the client does none
 * of it (rule 3).
 *
 * Factory `create(db)` (+ a default bound to the production database), like the other models.
 */
const crypto = require('crypto');
const db = require('../../../database');
const platformsModel = require('./platformsModel');
const establishmentClosuresModel = require('./establishmentClosuresModel');
const { platformDisplay } = require('../../catalogue/utils/platformDisplay');
const { textColorFor } = require('../../../shared/colorContrast');
const { todayIso, stayHasEnded } = require('../../../shared/localDate');
const { getNightBlocksFromTimes } = require('../../reservations/utils/occupancy');
const { heldStays } = require('../../catalogue/utils/stayHolds');

const DEFAULT_CLOSURE_LABEL = 'Fermeture établissement';

function shiftIso(iso, days) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function stayLabel(row) {
  return `${row.firstName || ''} ${row.lastName || ''}`.trim()
    || String(row.icalOriginalSummary || '').trim()
    || `Réservation #${row.id}`;
}

/**
 * A short fingerprint of what a range serves (rule 37): the open calendars compare it to know whether a month changed
 * without downloading it. It covers the stays and the closures, not the clock's `today`, but `past` is part of a stay.
 */
function stampOf(stays, closures) {
  return crypto.createHash('sha1').update(JSON.stringify([stays, closures])).digest('hex').slice(0, 16);
}

function createModel(database) {
  const platforms = platformsModel.create(database);
  const closures = establishmentClosuresModel.create(database);

  return {
    propertyExists(propertyId) {
      return Boolean(database.prepare('SELECT 1 FROM read_properties WHERE id = ?').get(Number(propertyId)));
    },

    listRange({ from, to, propertyId = null, today = todayIso() }) {
      let sql = `
        SELECT r.id, r.propertyId, p.name AS propertyName, r.startDate, r.endDate, r.checkInTime, r.checkOutTime, r.departureSasDoneAt,
               c.firstName, c.lastName, r.platform, r.icalOriginalSummary, r.bookingConflictAt
          FROM read_reservations r
          JOIN read_clients c ON c.id = r.clientId
          JOIN read_properties p ON p.id = r.propertyId
         WHERE r.kind = 'reservation' AND r.endDate >= ? AND r.startDate <= ?
      `;
      const params = [from, to];
      if (propertyId != null) { sql += ' AND r.propertyId = ?'; params.push(Number(propertyId)); }
      sql += ' ORDER BY r.startDate, r.id';

      const colorOf = platforms.colorResolver();
      const stays = database.prepare(sql).all(...params).map((row) => {
        const color = colorOf(row.platform);
        return {
          id: row.id,
          propertyId: row.propertyId,
          propertyName: row.propertyName,
          startDate: row.startDate,
          endDate: row.endDate,
          checkInTime: row.checkInTime,
          checkOutTime: row.checkOutTime,
          ...getNightBlocksFromTimes(row.checkInTime, row.checkOutTime),
          firstName: row.firstName,
          lastName: row.lastName,
          label: stayLabel(row),
          platform: row.platform,
          platformDisplay: platformDisplay(row.platform),
          color,
          textColor: textColorFor(color),
          past: stayHasEnded(row, today),
          bookingConflictAt: row.bookingConflictAt || null,
        };
      });

      // specs/reservations/domain-privatization.md rule 9 — a stay held on another property is drawn there too. It keeps the fiche's `id`
      // (the bar opens it) and gets its own `key`, since one fiche now has a bar per property.
      const holderOf = database.prepare(`
        SELECT r.platform, r.icalOriginalSummary, r.departureSasDoneAt, c.firstName, c.lastName FROM read_reservations r JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?
      `);
      const propertyName = database.prepare('SELECT name FROM read_properties WHERE id = ?');
      heldStays({ propertyId, from, to }).filter((stay) => stay.endDate >= from && stay.startDate <= to).forEach((stay) => {
        const holder = holderOf.get(stay.id);
        const property = propertyName.get(stay.propertyId);
        if (!holder || !property) return;
        const color = colorOf(holder.platform);
        stays.push({
          id: stay.id,
          key: `${stay.id}-${stay.propertyId}`,
          propertyId: stay.propertyId,
          propertyName: property.name,
          startDate: stay.startDate,
          endDate: stay.endDate,
          checkInTime: stay.checkInTime,
          checkOutTime: stay.checkOutTime,
          ...getNightBlocksFromTimes(stay.checkInTime, stay.checkOutTime),
          firstName: holder.firstName,
          lastName: holder.lastName,
          label: stay.label,
          platform: holder.platform,
          platformDisplay: platformDisplay(holder.platform),
          color,
          textColor: textColorFor(color),
          past: stayHasEnded({ ...stay, departureSasDoneAt: holder.departureSasDoneAt }, today),
          bookingConflictAt: null,
          held: true,
        });
      });
      stays.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id);

      // A closure ends on its reopening day, drawn to mid-day like a departure: it still touches `from`.
      const closureRows = closures
        .list({ propertyId: propertyId ?? undefined, from: shiftIso(from, -1), to: shiftIso(to, 1) })
        .map((row) => ({
          id: row.id,
          propertyId: row.propertyId,
          propertyName: row.propertyName || null,
          global: row.propertyId == null,
          label: row.label || DEFAULT_CLOSURE_LABEL,
          startDate: row.startDate,
          endDate: row.endDate,
        }));

      return { from, to, today, stamp: stampOf(stays, closureRows), stays, closures: closureRows };
    },
  };
}

const defaultModel = createModel(db);
defaultModel.create = createModel;

module.exports = defaultModel;
