/**
 * The bathrobes of the laundry (specs/linen/bathrobe-stay-option.md rules 13, 17-19). ONE reading, shared by the laundry's windows and the stock engine, so their figures agree
 * by construction.
 *
 *   - the STAY's bathrobes of a reservation: the units of its rows of the bathrobe article (offered ones included) — the stay bathrobes the arrival SAS sold and the sessions' units sit in rows
 *     of the same article — minus the units its sessions manage (the counts of its stored sessions, whichever row holds them), never below 0 — or adults + teens
 *     when no row holds it and the article is an internal property default (rule 13). They are dirty at departure (the stay's `endDate`).
 *   - the SESSIONS' bathrobes: what the live plugins declare through `ctx.equipmentHandouts`, read through the core module `equipmentHandouts` (the plugin names no resource). Out on the
 *     session's date, dirty at the end of that day: it reaches the laundry as a stay leaving the next morning would.
 */

const sdk = require('../sdk');

const ISO_FIRST = '0000-01-01';
const ISO_LAST = '9999-12-31';

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function createBathrobeUnits(database) {
  const hasColumn = (table, column) => {
    try { return database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column); } catch { return false; }
  };
  const HAS_FLAG = hasColumn('options', 'countsAsBathrobe');
  const HAS_DISPLAY = hasColumn('options', 'displayToClient');
  const bathrobeIds = () => (HAS_FLAG ? database.prepare('SELECT id FROM read_options WHERE countsAsBathrobe = 1').all().map((r) => Number(r.id)) : []);

  /** Every handout of the sessions of the live plugins (all dates: a stay's managed units are subtracted from its rows whatever the day). */
  const handouts = () => {
    const ids = new Set(bathrobeIds());
    if (ids.size === 0) return [];
    return sdk.coreModule('equipmentHandouts').list({ from: ISO_FIRST, to: ISO_LAST }).filter((h) => ids.has(Number(h.optionId)));
  };

  /**
   * The units the stay's sessions manage when no live plugin declares them (the plugin that hands them out is off): read from the stored sessions through the core module,
   * so a row's session units are still not the stay's.
   */
  const storedSessionUnits = (reservationId) => {
    try {
      const sessionEquipment = sdk.coreModule('sessionEquipment');
      return bathrobeIds().reduce((sum, optionId) => sum + sessionEquipment.storedTotal(database, reservationId, optionId), 0);
    } catch { return 0; }
  };

  /** The stay's bathrobes: `Map<reservationId, { endDate, units }>` (reservations with none are absent). */
  function stayUnits(given = handouts()) {
    if (!HAS_FLAG) return new Map();
    const managed = new Map();
    for (const h of given) if (h.reservationId != null) managed.set(h.reservationId, (managed.get(h.reservationId) || 0) + h.units);
    const out = new Map();
    const rows = database.prepare(`
      SELECT r.id AS reservationId, r.endDate AS endDate, COALESCE(SUM(ro.quantity), 0) AS held
        FROM read_reservations r
        JOIN read_reservation_options ro ON ro.reservationId = r.id
        JOIN read_options o ON o.id = ro.optionId AND o.countsAsBathrobe = 1
       WHERE r.kind = 'reservation'
       GROUP BY r.id
    `).all();
    for (const row of rows) {
      const sessions = managed.has(Number(row.reservationId)) ? managed.get(Number(row.reservationId)) : storedSessionUnits(Number(row.reservationId));
      const units = Math.max(0, Math.floor(Number(row.held) || 0) - sessions);
      if (units > 0) out.set(Number(row.reservationId), { endDate: row.endDate, units });
    }
    // An internal property default counts adults + teens when no row holds the article (rule 13).
    if (HAS_DISPLAY && hasColumn('reservations', 'adults')) {
      const defaults = database.prepare(`
        SELECT res.id AS reservationId, res.endDate AS endDate, COALESCE(res.adults, 0) AS adults, COALESCE(res.teens, 0) AS teens
          FROM read_reservations res
          JOIN read_property_option_defaults pod ON pod.propertyId = res.propertyId
          JOIN read_options o ON o.id = pod.optionId
         WHERE o.countsAsBathrobe = 1 AND COALESCE(o.displayToClient, 1) = 0 AND res.kind = 'reservation'
      `).all();
      // The default stands unless the rows hold stay bathrobes of their own: a row that only holds the sessions' units is no stay bathrobe.
      for (const row of defaults.filter((d) => !out.has(Number(d.reservationId)))) out.set(Number(row.reservationId), { endDate: row.endDate, units: Math.max(1, Number(row.adults) + Number(row.teens)) });
    }
    return out;
  }

  /**
   * One reading of the handouts and of the stays' units for a whole request: the ledger asks for many windows, and each would otherwise read them all again.
   * Pass the scope to `dropOffForWindow`; without one, each call reads afresh.
   */
  function scope() {
    let given = null;
    let stay = null;
    return {
      handouts: () => { if (given === null) given = handouts(); return given; },
      stayUnits() { if (stay === null) stay = stayUnits(this.handouts()); return stay; },
    };
  }

  /** The stay's bathrobes that leave on `(startExclusive, endInclusive]`, plus the sessions' that reach the laundry in it. */
  function dropOffForWindow(startExclusive, endInclusive, memo = null) {
    const given = memo ? memo.handouts() : handouts();
    let stay = 0;
    for (const { endDate, units } of (memo ? memo.stayUnits() : stayUnits(given)).values()) if (endDate > startExclusive && endDate <= endInclusive) stay += units;
    // A session on day d is dirty at the end of d: the day it joins a window is d + 1.
    const sessions = given.filter((h) => addDays(h.date, 1) > startExclusive && addDays(h.date, 1) <= endInclusive).reduce((sum, h) => sum + h.units, 0);
    return { bathrobes: stay + sessions };
  }

  return { stayUnits, handouts, dropOffForWindow, scope };
}

module.exports = { createBathrobeUnits, addDays };
