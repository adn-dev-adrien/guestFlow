/**
 * The per-person equipment that the sessions hand out (specs/linen/bathrobe-stay-option.md rules 17-19), declared through `ctx.equipmentHandouts`: one row per live session of a resource
 * whose equipment is an option article, on the session's date — `{ date, units, optionId, reservationId }`. Hosted: the count typed on the session (rule 22 of per-person-equipment,
 * `reservationId` names the stay); outside: the people, since the included units are handed out too (`reservationId` null). A resource with no equipment, a stay that is not a
 * reservation, a visit marked absent: nothing. The laundry reads these through the core module `equipmentHandouts` and names no resource.
 */

const OPTION_REF = /^option:([1-9]\d*)$/;

function createEquipmentHandouts(db) {
  const columns = (table) => {
    try { return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)); } catch { return new Set(); }
  };

  function list({ from, to }) {
    if (!columns('resources').has('equipmentArticleRef')) return [];
    const out = [];
    const optionOf = (ref) => { const match = OPTION_REF.exec(String(ref || '')); return match ? Number(match[1]) : null; };
    const hosted = db.prepare(`
      SELECT rr.reservationId AS reservationId, rr.sessions AS sessions, res.equipmentArticleRef AS ref
        FROM read_reservation_resources rr
        JOIN read_resources res ON res.id = rr.resourceId
        JOIN read_reservations r ON r.id = rr.reservationId
       WHERE r.kind = 'reservation' AND rr.sessions IS NOT NULL AND res.equipmentArticleRef LIKE 'option:%'
    `).all();
    for (const row of hosted) {
      const optionId = optionOf(row.ref);
      let sessions = [];
      try { const parsed = JSON.parse(row.sessions || '[]'); sessions = Array.isArray(parsed) ? parsed : []; } catch { sessions = []; }
      for (const session of sessions) {
        const units = Math.floor(Number(session && session.equipment));
        if (optionId && units > 0 && session.date >= from && session.date <= to) out.push({ date: session.date, units, optionId, reservationId: Number(row.reservationId) });
      }
    }
    const bookings = columns('resource_bookings');
    if (bookings.size > 0) {
      const outside = db.prepare(`
        SELECT rb.date AS date, rb.people AS people, res.equipmentArticleRef AS ref
          FROM resource_bookings rb
          JOIN read_resources res ON res.id = rb.resourceId
         WHERE rb.reservationId IS NULL AND rb.people > 0 AND rb.date >= ? AND rb.date <= ?
           AND res.equipmentArticleRef LIKE 'option:%' ${bookings.has('noShowAt') ? 'AND rb.noShowAt IS NULL' : ''}
      `).all(from, to);
      for (const row of outside) {
        const optionId = optionOf(row.ref);
        if (optionId) out.push({ date: row.date, units: Math.floor(Number(row.people)), optionId, reservationId: null });
      }
    }
    // Rule 19 — a unit of the equipment article sold alone on a visit (a line of the visit's sale, the equipment line the people already cover left out) is handed out on the visit's date.
    if (bookings.has('saleRef') && columns('standalone_sale_lines').size > 0) {
      const sold = db.prepare(`
        SELECT rb.date AS date, l.articleRef AS ref, l.quantity AS quantity
          FROM resource_bookings rb
          JOIN standalone_sales s ON 'standalone:' || s.id = rb.saleRef
          JOIN standalone_sale_lines l ON l.saleId = s.id
         WHERE rb.reservationId IS NULL AND rb.date >= ? AND rb.date <= ? ${bookings.has('noShowAt') ? 'AND rb.noShowAt IS NULL' : ''}
           AND s.status <> 'cancelled' AND s.cancelledAt IS NULL AND l.cancelledAt IS NULL
           AND (l.fulfilmentRef IS NULL OR l.fulfilmentRef NOT LIKE '%:equipment')
           AND l.articleRef IN (SELECT DISTINCT equipmentArticleRef FROM read_resources WHERE equipmentArticleRef LIKE 'option:%')
      `).all(from, to);
      for (const row of sold) {
        const optionId = optionOf(row.ref);
        const units = Math.floor(Number(row.quantity));
        if (optionId && units > 0) out.push({ date: row.date, units, optionId, reservationId: null });
      }
    }
    return out;
  }

  return { list };
}

module.exports = { createEquipmentHandouts };
