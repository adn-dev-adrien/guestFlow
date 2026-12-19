/**
 * The one list of sessions of the resources that show on the planning (`resources.showsPlanningCard = 1`)
 * — specs/resources/resource-ignition-and-session-push.md rule 2. The planning's ignition cards and the
 * ignition / session-start pushes all read it, so a session is never counted by one and missed by the other.
 *
 *   - stay sessions: `reservation_resources.sessions` of a `kind = 'reservation'` reservation (a devis has none);
 *   - outside-stay sessions: `resource_bookings` rows with a date and a start, not marked no-show.
 *
 * Nothing is stored ahead of time: a deleted or moved session simply stops being in the list.
 *
 * One entry:
 *   { source: 'stay'|'outside', sourceId, reservationId, bookingId, lineId, resourceId, resourceName, date, start, end,
 *     done, ignitionDone, equipment, equipmentArticleRef, heatUpMinutes, heatRetentionMinutes, client, place, propertyId }
 * `sourceId` is the reservation (stay) or the booking (outside); `client` is a display name that never comes out
 * empty; `place` is the logement's name, '' when there is none.
 */

const sdk = require('../sdk');

const { formatTimeShort } = sdk.coreModule('dateFr');

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function columnsOf(database, table) {
  try { return database.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name); } catch { return []; }
}

function parseSessions(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let list;
  try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list
    .map((s) => ({
      date: String(s?.date || '').slice(0, 10),
      start: formatTimeShort(s?.start) || '',
      end: formatTimeShort(s?.end) || '',
      done: Boolean(s?.done),
      ignitionDone: Boolean(s?.ignitionDone),
      equipment: Number.isInteger(Number(s?.equipment)) && Number(s.equipment) > 0 ? Number(s.equipment) : 0,
    }))
    .filter((s) => ISO_DAY.test(s.date));
}

const nameOf = (row) => `${row.firstName || ''} ${row.lastName || ''}`.trim();

function createSessionList(database) {
  // The thermal columns landed with specs/resources/hourly-resource-quantity-and-sas-scheduling.md; a minimal
  // test schema without them simply never produces an ignition.
  const resourceColumns = columnsOf(database, 'resources');
  const THERMAL_SELECT = resourceColumns.includes('heatUpMinutes') && resourceColumns.includes('heatRetentionMinutes')
    ? 'rs.heatUpMinutes AS heatUpMinutes, rs.heatRetentionMinutes AS heatRetentionMinutes,'
    : '0 AS heatUpMinutes, 0 AS heatRetentionMinutes,';
  const HAS_EQUIPMENT = resourceColumns.includes('equipmentArticleRef');
  const HAS_LINE_ID = columnsOf(database, 'reservation_resources').includes('lineId');
  const stayStatement = (() => {
    try {
      return database.prepare(`
        SELECT
          rr.reservationId AS reservationId,
          rr.resourceId AS resourceId,
          ${HAS_LINE_ID ? 'rr.lineId' : 'NULL'} AS lineId,
          rr.sessions AS sessions,
          rs.name AS name,
          ${HAS_EQUIPMENT ? 'rs.equipmentArticleRef' : 'NULL'} AS equipmentArticleRef,
          ${THERMAL_SELECT}
          COALESCE(cli.firstName, '') AS firstName,
          COALESCE(cli.lastName,  '') AS lastName,
          res.icalOriginalSummary AS icalOriginalSummary,
          res.propertyId AS propertyId,
          COALESCE(prop.name, '') AS propertyName
        FROM read_reservation_resources rr
        JOIN read_resources rs ON rs.id = rr.resourceId
        JOIN read_reservations res ON res.id = rr.reservationId
        LEFT JOIN read_clients cli ON cli.id = res.clientId
        LEFT JOIN read_properties prop ON prop.id = res.propertyId
        WHERE rs.showsPlanningCard = 1
          AND res.kind = 'reservation'
          AND rr.sessions IS NOT NULL
          AND TRIM(rr.sessions) != ''
      `);
    } catch { return null; }
  })();

  // Prepared on each read: the table belongs to the plugin and may be absent or older than `ignitionDoneAt`
  // (specs/resources/resource-ignition-task.md rule 8).
  function bookingRows() {
    const cols = columnsOf(database, 'resource_bookings');
    if (cols.length === 0) return [];
    const has = (c) => cols.includes(c);
    try {
      return database.prepare(`
        SELECT
          rb.id AS bookingId,
          rb.resourceId AS resourceId,
          ${has('reservationId') ? 'rb.reservationId' : 'NULL'} AS reservationId,
          rb.date AS date,
          rb.startTime AS startTime,
          rb.endTime AS endTime,
          ${has('ignitionDoneAt') ? 'rb.ignitionDoneAt' : 'NULL'} AS ignitionDoneAt,
          rs.name AS name,
          ${THERMAL_SELECT}
          COALESCE(cli.firstName, '') AS firstName,
          COALESCE(cli.lastName,  '') AS lastName,
          ${has('propertyId') ? 'rb.propertyId' : 'NULL'} AS propertyId,
          COALESCE(prop.name, '') AS propertyName
        FROM resource_bookings rb
        JOIN read_resources rs ON rs.id = rb.resourceId
        LEFT JOIN read_clients cli ON cli.id = ${has('clientId') ? 'rb.clientId' : 'NULL'}
        LEFT JOIN read_properties prop ON prop.id = ${has('propertyId') ? 'rb.propertyId' : 'NULL'}
        WHERE rs.showsPlanningCard = 1
          ${has('noShowAt') ? 'AND rb.noShowAt IS NULL' : ''}
          AND rb.date IS NOT NULL AND rb.startTime IS NOT NULL
      `).all();
    } catch { return []; }
  }

  const thermalOf = (row) => ({
    heatUpMinutes: Math.max(0, Number(row.heatUpMinutes) || 0),
    heatRetentionMinutes: Math.max(0, Number(row.heatRetentionMinutes) || 0),
  });

  function staySessions() {
    if (!stayStatement) return [];
    return stayStatement.all().flatMap((r) => {
      const client = nameOf(r) || (r.icalOriginalSummary && String(r.icalOriginalSummary).trim()) || `Réservation #${r.reservationId}`;
      return parseSessions(r.sessions).map((s) => ({
        source: 'stay',
        sourceId: Number(r.reservationId),
        reservationId: r.reservationId,
        bookingId: null,
        // Rule 85 of resource-ignition-task: a stay may hold two lines of one resource, each with sessions of its own.
        lineId: r.lineId == null ? null : Number(r.lineId),
        resourceId: r.resourceId,
        resourceName: r.name || 'Ressource',
        date: s.date,
        start: s.start,
        end: s.end,
        done: s.done,
        ignitionDone: s.ignitionDone,
        equipment: s.equipment,
        equipmentArticleRef: r.equipmentArticleRef || null,
        ...thermalOf(r),
        client,
        place: r.propertyName || '',
        propertyId: r.propertyId == null ? null : Number(r.propertyId),
      }));
    });
  }

  function outsideSessions() {
    return bookingRows().map((b) => ({
      source: 'outside',
      sourceId: Number(b.bookingId),
      reservationId: b.reservationId == null ? null : Number(b.reservationId),
      bookingId: Number(b.bookingId),
      lineId: null,
      resourceId: b.resourceId,
      resourceName: b.name || 'Ressource',
      date: String(b.date || '').slice(0, 10),
      start: formatTimeShort(b.startTime) || '',
      end: formatTimeShort(b.endTime) || '',
      done: false,
      ignitionDone: Boolean(b.ignitionDoneAt),
      equipment: 0,
      equipmentArticleRef: null,
      ...thermalOf(b),
      client: nameOf(b) || `Séance #${b.bookingId}`,
      place: b.propertyName || '',
      propertyId: b.propertyId == null ? null : Number(b.propertyId),
    })).filter((s) => ISO_DAY.test(s.date));
  }

  return {
    /** Every session, stay then outside, in no particular order. */
    all: () => [...staySessions(), ...outsideSessions()],
  };
}

module.exports = { createSessionList };
