/**
 * Arrival-SAS resource scheduling — the DB-facing half of
 * specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.4.
 *
 * An hourly resource is sold by the hour on the quote; the hours are placed on real slots with the
 * guest at check-in. This model assembles what the picker needs (hours still owed + every slot of the
 * stay, classified) and re-validates what comes back, so a stale payload can never double-book.
 *
 * All the time reasoning lives in `utils/resourceAvailability` (pure, clock injected). Here we only
 * fetch: the resource row, its per-property rate, the reservation's sold hours, and the occupancy.
 */

const resourcesModel = require('../sdk').coreModule('resourcesModel');

// The local day, like the local hour it is paired with (specs/accounting/finance-dashboard-redesign.md rule 37);
// kept in the plugin so its package does not require a newer core.
const pad2 = (n) => String(n).padStart(2, '0');
const localIsoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const resourceOccupancyModel = require('./occupancyModel');
const { buildDays, validateBlock, toAbsMinutes } = require('./availability');
const { eveningSupplement, eveningCreditOf, toMinutes } = require('./hourlyPricing');
const { rateGridOf } = require('./bookingPricing');
const { createEquipment } = require('./equipment');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function eachDate(startDate, endDate) {
  if (!ISO_DATE.test(String(startDate))) return [];
  const out = [];
  const last = ISO_DATE.test(String(endDate)) ? endDate : startDate;
  for (let d = startDate; d <= last && out.length < 62; ) {
    out.push(d);
    const next = new Date(`${d}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    d = next.toISOString().slice(0, 10);
  }
  return out;
}

const sdk = require('../sdk');
const { roundMoneyOrZero: round2 } = sdk.coreModule('money');

function createModel(database) {
  const resources = resourcesModel.create(database);
  const occupancy = resourceOccupancyModel.create(database);

  const hasColumn = (table, column) => {
    try { return database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column); }
    catch { return false; }
  };
  const HAS_SESSIONS = hasColumn('reservation_resources', 'sessions');
  const HAS_RANK = hasColumn('reservation_resources', 'rankAfterMinutes');
  const HAS_LINE_ID = hasColumn('reservation_resources', 'lineId');
  const HAS_COMPONENTS = hasColumn('reservation_resources', 'components');
  // specs/pricing/pricing-components.md rule 90.3 — the evening a session line already carries as its component, in euros.
  const eveningComponentOf = (raw) => {
    let list = [];
    try { list = raw ? JSON.parse(raw) : []; } catch { list = []; }
    return Array.isArray(list) ? list.filter((c) => c && c.kind === 'evening').reduce((sum, c) => sum + (Number(c.cents) || 0), 0) / 100 : 0;
  };

  /** The hourly-schedulable resources sold on this reservation, with what they still owe. */
  /**
   * The stored sessions, each keeping the rank origin its line was priced with (`rankAfterMinutes`, loop r3 R3-2) that `occupancy.parseSessions` leaves out.
   * The line's own rank origin (its column) sits on its earliest session when no session names it: a fiche re-save may send plain sessions back.
   */
  function sessionsOf(raw, lineRank = 0) {
    const ranks = new Map();
    try {
      (JSON.parse(raw) || []).forEach((s) => { if (Number(s && s.rankAfterMinutes) > 0) ranks.set(`${String(s.date).slice(0, 10)}|${toMinutes(s.start)}`, Number(s.rankAfterMinutes)); });
    } catch { /* no stored sessions */ }
    // The count of equipment typed on a session (specs/resources/per-person-equipment.md rule 18), which `parseSessions` leaves out too.
    const counts = new Map();
    try {
      (JSON.parse(raw) || []).forEach((s) => { if (Number(s && s.equipment) > 0) counts.set(`${String(s.date).slice(0, 10)}|${toMinutes(s.start)}`, Number(s.equipment)); });
    } catch { /* no stored sessions */ }
    const parsed = occupancy.parseSessions(raw).map((s) => {
      const rank = ranks.get(`${s.date}|${toMinutes(s.start)}`);
      const equipment = counts.get(`${s.date}|${toMinutes(s.start)}`);
      return { ...s, ...(rank ? { rankAfterMinutes: rank } : {}), ...(equipment ? { equipment } : {}) };
    });
    if (!(Number(lineRank) > 0) || parsed.some((s) => s.rankAfterMinutes > 0) || parsed.length === 0) return parsed;
    const earliest = parsed.reduce((best, s, i) => (`${s.date}T${s.start}` < `${parsed[best].date}T${parsed[best].start}` ? i : best), 0);
    return parsed.map((s, i) => (i === earliest ? { ...s, rankAfterMinutes: Number(lineRank) } : s));
  }

  function equipmentFieldOf(resource) {
    const found = createEquipment({ db: database }).of(resource);
    return found ? { label: found.label, max: Number(resource.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : 20 } : null;
  }

  function soldLines(reservation, { scheduledOnly = true } = {}) {
    let rows;
    try {
      rows = database.prepare(`
        SELECT ${HAS_LINE_ID ? 'rr.lineId' : 'NULL AS lineId'}, rr.resourceId, rr.quantity, rr.unitPrice, rr.billedUnits, rr.totalPrice, rr.offered,
          ${HAS_RANK ? 'rr.rankAfterMinutes' : 'NULL AS rankAfterMinutes'}, ${HAS_SESSIONS ? 'rr.sessions' : 'NULL AS sessions'}, ${HAS_COMPONENTS ? 'rr.components' : 'NULL AS components'}
        FROM reservation_resources rr
        JOIN resources r ON r.id = rr.resourceId
        WHERE rr.reservationId = ? ${scheduledOnly ? 'AND r.showsPlanningCard = 1' : ''} AND r.priceType = 'per_hour'
      `).all(Number(reservation.id));
    } catch { return []; }

    const freeTaken = new Set();
    return rows.map((row) => {
      const resource = resources.list(Number(reservation.propertyId))
        .find((r) => Number(r.id) === Number(row.resourceId));
      if (!resource) return null;
      const sessions = sessionsOf(row.sessions, row.rankAfterMinutes);
      const placedMinutes = sessions.reduce(
        (sum, s) => sum + Math.max(0, toMinutes(s.end) - toMinutes(s.start)),
        0,
      );
      const hoursSold = Math.max(0, Number(row.quantity) || 0);
      const hoursPlaced = round2(placedMinutes / 60);
      // What the sold line already bills above the day rate — a line priced from evening sessions
      // before the sale carries its evening difference in its own amount (rule 30). An offered line
      // keeps its real amount in unitPrice × its paid hours (loop r3 R3-3: the stored `billedUnits` of a legacy row is gross of the free hour). The evening
      // component the SAS put on the line is not the sale's: it is the supplement itself, recomputed whole on every commit (pricing-components rule 90.3).
      // Loop r2 R2-2 — what the line bills above the same hours in the day band, ranks and free minutes as the engine counts them (the lodging's offered minutes sit on the
      // resource's first line); `price × billedUnits` ignored the following-hours rate and billed an evening the line already carried a second time.
      const resourceId = Number(row.resourceId);
      const free = freeTaken.has(resourceId) ? 0 : Number(resource.freeMinutes || 0);
      freeTaken.add(resourceId);
      const lineAmount = Number(row.offered) === 1
        ? round2((Number(row.unitPrice) || 0) * Math.max(0, hoursSold - free / 60))
        : round2(Number(row.totalPrice || 0) - eveningComponentOf(row.components));
      // Loop r3 R3-2 — the rank origin the line was priced with (an app order's rest continues the bath its held hours began).
      const rankAfterMinutes = Math.max(0, Number(row.rankAfterMinutes) || 0, ...sessions.map((s) => Number(s.rankAfterMinutes) || 0));
      const eveningCredit = eveningCreditOf({
        amount: lineAmount, sessions, hours: hoursSold, rankAfterMinutes,
      }, gridOf(resource), free);
      return {
        lineId: row.lineId,
        componentAmount: eveningComponentOf(row.components),
        orderCharged: orderChargedFor(reservation.id, resource),
        resource,
        sessions,
        hoursSold,
        hoursPlaced,
        hoursRemaining: Math.max(0, round2(hoursSold - hoursPlaced)),
        eveningCredit,
      };
    }).filter(Boolean);
  }

  function soldSchedulableResources(reservation) {
    const perLine = soldLines(reservation);
    // Rule 85: a stay may hold several lines of one resource. The step speaks per resource: the hours sold and placed and the evening
    // credit of every line add up, and the sessions of every line are the resource's sessions.
    const byResource = new Map();
    for (const entry of perLine) {
      const held = byResource.get(Number(entry.resource.id));
      if (!held) { byResource.set(Number(entry.resource.id), entry); continue; }
      const hoursSold = round2(held.hoursSold + entry.hoursSold);
      const hoursPlaced = round2(held.hoursPlaced + entry.hoursPlaced);
      byResource.set(Number(entry.resource.id), {
        ...held, sessions: [...held.sessions, ...entry.sessions], hoursSold, hoursPlaced,
        hoursRemaining: Math.max(0, round2(hoursSold - hoursPlaced)), eveningCredit: round2(held.eveningCredit + entry.eveningCredit),
      });
    }
    return [...byResource.values()];
  }

  /**
   * What the guest app's orders already bill for this resource's evening on the fiche (guest-app rule 82): the lines of the stay an order
   * sold under the supplement's own words (`orderRef = order:<id>:<n>`, pricing-components rules 13, 25). The arrival recompute does not
   * bill that evening again.
   */
  function orderChargedFor(reservationId, resource) {
    if (!hasColumn('reservation_custom_options', 'orderRef')) return 0;
    // A bath the guest moves on the note sells the same keyed line with no order (specs/guest-app/guest-bath-session-move.md rule 11): the key alone is enough.
    // Loop t2 N-6 — by the stable key the order gave the line (`evening:resource:<id>`), never by its label: a second supplement of the stay
    // is numbered « … (2) » (pricing-components rule 94). A line written before the key existed is still read by its words.
    const keyed = hasColumn('reservation_custom_options', 'fulfilmentRef');
    const label = `${resource.name} — supplément soirée`;
    try {
      const rows = keyed
        ? database.prepare(`SELECT amount FROM reservation_custom_options
                             WHERE reservationId = ? AND (fulfilmentRef = ? OR (orderRef LIKE 'order:%' AND fulfilmentRef IS NULL AND description = ?))`)
          .all(Number(reservationId), `evening:resource:${Number(resource.id)}`, label)
        : database.prepare(`SELECT amount FROM reservation_custom_options
                             WHERE reservationId = ? AND orderRef LIKE 'order:%' AND description = ?`)
          .all(Number(reservationId), label);
      return round2(rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0));
    } catch { return 0; }
  }

  const supplementLabel = (entry) => `${entry.resource.name} — supplément soirée`;

  function gridOf(resource) {
    return {
      ...rateGridOf(resource, { external: false }),
      eveningStart: resource.hourlyEveningStart || null,
      slotMinutes: Number(resource.slotDuration || 60),
      openTime: resource.openTime,
      closeTime: resource.closeTime,
      minMinutes: resource.minimumUsageMinutes,
    };
  }

  // `free`: the offered minutes the earliest block's ranks start after (hourly-extra-hour-rates rule 3); the per-session figures of a screen have none.
  function eveningOf(entry, blocks, free = 0) {
    return eveningSupplement(blocks, gridOf(entry.resource), free);
  }

  /**
   * The evening supplements a stay owes (§3.4 rules 22, 30): for each sold schedulable resource, the
   * evening difference of ALL its hours on a slot — `blocksByResource` for the resources the SAS
   * re-placed, the stored sessions for the others — minus what the sold line already bills for the
   * evening. Recomputed from scratch, so it is billed once whatever the number of commits.
   */
  /** A block the SAS places where a stored session of a continued bath already lies keeps that session's rank origin; a block moved elsewhere ranks fresh (loop r3 R3-2). */
  function withStoredRanks(entry, blocks) {
    const stored = new Map(entry.sessions.filter((s) => s.rankAfterMinutes > 0).map((s) => [`${s.date}|${s.start}|${s.end}`, s.rankAfterMinutes]));
    return blocks.map((b) => (stored.has(`${b.date}|${b.start}|${b.end}`) ? { ...b, rankAfterMinutes: stored.get(`${b.date}|${b.start}|${b.end}`) } : b));
  }

  function supplementsFor(entries, blocksByResource = new Map()) {
    return entries.map((entry) => {
      const id = Number(entry.resource.id);
      const blocks = blocksByResource.has(id) ? withStoredRanks(entry, blocksByResource.get(id)) : entry.sessions;
      const amount = supplementOf(entry, blocks);
      return { resourceId: id, label: supplementLabel(entry), amount };
    }).filter((s) => s.amount > 0);
  }

  /** One resource's supplement for a set of blocks, what the SAS recap shows as it changes. */
  function supplementOf(entry, blocks) {
    return Math.max(0, round2(eveningOf(entry, blocks, Number(entry.resource.freeMinutes || 0)) - entry.eveningCredit - (entry.orderCharged || 0)));
  }

  /** The supplements of the stored sessions — a commit whose scheduling step did not run. */
  function storedSupplements(reservation) {
    return supplementsFor(soldSchedulableResources(reservation));
  }

  /**
   * `notBefore` = max(now, check-in) and `notAfter` = check-out, both in absolute minutes.
   * `now` is injectable so the payload is reproducible under test.
   */
  function stayBounds(reservation, now = new Date()) {
    const checkIn = toAbsMinutes(reservation.startDate, reservation.checkInTime || '15:00');
    const checkOut = toAbsMinutes(reservation.endDate || reservation.startDate, reservation.checkOutTime || '10:00');
    // The local day, like the local hour beside it: between midnight and 02:00 in Paris the UTC day is
    // still yesterday, which put « not before » a day early.
    const nowIso = localIsoDate(now);
    const nowAbs = toAbsMinutes(nowIso, `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
    return { notBefore: Math.max(checkIn, nowAbs), notAfter: checkOut };
  }

  /**
   * Days + classified slots for one resource of one reservation.
   * `pending` are the blocks already placed in the current SAS run: they are not persisted yet, but
   * they occupy their slot and — crucially — keep the resource warm for the next one (§3.4 rule 25).
   */
  function daysFor({ reservation, entry, pending = [], now = new Date() }) {
    const { notBefore, notAfter } = stayBounds(reservation, now);
    const stored = occupancy.listForStay({
      resourceId: entry.resource.id,
      startDate: reservation.startDate,
      endDate: reservation.endDate,
      // This reservation's own hours are replaced by what the SAS commits, so they must not block it.
      excludeReservationId: Number(reservation.id),
      forReservationId: Number(reservation.id),
    });
    return buildDays({
      resource: entry.resource,
      dayRate: Number(entry.resource.price || 0),
      stayDates: eachDate(reservation.startDate, reservation.endDate),
      occupancy: stored,
      pending: pending.map((b) => ({ date: b.date, start: b.start, end: b.end })),
      notBefore,
      notAfter,
    });
  }

  /** The whole « Planifier les ressources » step payload. `applicable: false` → the step is skipped. */
  function getSchedulingPayload(reservation, { now = new Date(), withDays = true } = {}) {
    const entries = soldSchedulableResources(reservation);
    const pending = [];
    const resourcesPayload = entries.map((entry) => ({
      resourceId: Number(entry.resource.id),
      name: entry.resource.name,
      hoursSold: entry.hoursSold,
      hoursPlaced: entry.hoursPlaced,
      hoursRemaining: entry.hoursRemaining,
      slotDuration: Number(entry.resource.slotDuration || 60),
      minimumUsageMinutes: Number(entry.resource.minimumUsageMinutes || 0),
      // Re-opening the SAS starts from the hours already placed (§3.4 rule 26), each with its own
      // « +X € » badge, as a freshly placed block shows it.
      sessions: entry.sessions.map(({ rankAfterMinutes, ...session }) => ({ ...session, supplement: eveningOf(entry, [{ ...session, rankAfterMinutes }]) })),
      // Rule 19 — the equipment per person the picker may count on a session: its name and the most per session, when the resource has one.
      equipment: equipmentFieldOf(entry.resource),
      // What the stored hours owe now — the recap's line until the operator moves a block (rule 32).
      supplement: supplementOf(entry, entry.sessions),
      supplementLabel: supplementLabel(entry),
      ...(withDays ? { days: daysFor({ reservation, entry, pending, now }) } : {}),
    }));
    return {
      applicable: resourcesPayload.some((r) => r.hoursRemaining > 0),
      resources: resourcesPayload,
    };
  }

  /** Slots for ONE resource, refreshed as the operator places blocks. */
  function getFreeSlots({ reservation, resourceId, pending = [], now = new Date() }) {
    const entry = soldSchedulableResources(reservation)
      .find((e) => Number(e.resource.id) === Number(resourceId));
    if (!entry) return null;
    // `pending` is every block on the picker (rule 26), so its supplement is the resource's.
    // `hoursRemaining` is the hours sold minus every block on the picker (rule 26), so the card never
    // does that subtraction itself (specs/resources/resource-supplements-total-server-side.md Q3).
    const placedMinutes = pending.reduce((sum, b) => sum + Math.max(0, toMinutes(b.end) - toMinutes(b.start)), 0);
    return {
      days: daysFor({ reservation, entry, pending, now }),
      supplement: supplementOf(entry, pending),
      hoursRemaining: Math.max(0, round2(entry.hoursSold - placedMinutes / 60)),
    };
  }

  /**
   * Authoritative check of everything the SAS wants to write. Blocks are validated **cumulatively**:
   * each one sees the ones before it, so two blocks in the same payload cannot overlap each other.
   * Returns the first offender, or `{ ok: true }` with the per-resource evening supplements.
   */
  function validateBlocks({ reservation, blocks = [], resourceIds = [], now = new Date() }) {
    const entries = soldSchedulableResources(reservation);
    const { notBefore, notAfter } = stayBounds(reservation, now);
    // resourceId → blocks accepted so far. A resource the picker showed starts empty: removing all its
    // blocks clears its sessions, so its supplement goes too.
    const accepted = new Map(resourceIds.map((id) => [Number(id), []]));

    for (const block of blocks) {
      const entry = entries.find((e) => Number(e.resource.id) === Number(block?.resourceId));
      if (!entry) return { ok: false, block, reason: 'unknown' };

      const already = accepted.get(Number(block.resourceId)) || [];
      const usedMinutes = already.reduce((sum, b) => sum + (toMinutes(b.end) - toMinutes(b.start)), 0);
      // The SAS REPLACES this reservation's sessions, so the budget is the full sold hours, not the
      // remainder — re-opening a completed SAS must be able to move a block, not just add one.
      const budgetMinutes = Math.max(0, Math.round(entry.hoursSold * 60) - usedMinutes);

      const stored = occupancy.listForStay({
        resourceId: entry.resource.id,
        startDate: reservation.startDate,
        endDate: reservation.endDate,
        excludeReservationId: Number(reservation.id),
        forReservationId: Number(reservation.id),
      });

      const verdict = validateBlock({
        resource: entry.resource,
        block,
        occupancy: [...stored, ...already.map((b) => ({ date: b.date, start: b.start, end: b.end }))],
        notBefore,
        notAfter,
        remainingMinutes: budgetMinutes,
        neighbours: blocks.filter((other) => other !== block && Number(other?.resourceId) === Number(block.resourceId)),
      });
      if (!verdict.ok) return { ok: false, block, reason: verdict.reason };

      accepted.set(Number(block.resourceId), [...already, block]);
    }

    return { ok: true, supplements: supplementsFor(entries, accepted) };
  }

  /**
   * Resource-ignition-task rule 9 — the first stored session of the reservation that the blocks would move while it is locked (its ignition time
   * passed, or its « Démarrer » ticked), `{ resourceId, date, start }`, or null. Only the resources the picker showed are judged, as `write` only
   * replaces those.
   */
  function lockedMove({ reservation, blocks = [], resourceIds = [], now = new Date() }) {
    if (!HAS_SESSIONS) return null;
    const byResource = new Map(resourceIds.map((id) => [Number(id), []]));
    for (const block of blocks) {
      const id = Number(block && block.resourceId);
      if (id) byResource.set(id, [...(byResource.get(id) || []), block]);
    }
    const storedOf = (resourceId) => database.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ? AND resourceId = ?')
      .all(Number(reservation.id), resourceId).flatMap((row) => {
        try { const list = JSON.parse(row.sessions || '[]'); return Array.isArray(list) ? list.filter((s) => s && s.date) : []; } catch { return []; }
      });
    const heatUpOf = (resourceId) => {
      try { return (database.prepare('SELECT heatUpMinutes FROM resources WHERE id = ?').get(resourceId) || {}).heatUpMinutes; } catch { return 0; }
    };
    return sdk.coreModule('sessionMoveLock').firstLockedMoveOfLines(
      [...byResource].map(([resourceId, sessions]) => ({ resourceId, sessions })),
      { storedOf, heatUpOf, now },
    );
  }

  /** What a stay's sessions of a resource owe in the evening beyond the day, in euros (the arrival's own formula, ranks and free minutes included). */
  function eveningNeed({ resourceId, propertyId, sessions = [] }) {
    const resource = resources.list(Number(propertyId)).find((r) => Number(r.id) === Number(resourceId));
    return resource ? Math.max(0, round2(eveningOf({ resource }, sessions, Number(resource.freeMinutes || 0)))) : 0;
  }

  /** The evening each of the stay's lines of a resource already bills, in euros: `[{ lineId, amount }]` (sold in the evening, or the component the SAS wrote). */
  function eveningLines({ reservation, resourceId }) {
    return soldLines(reservation, { scheduledOnly: false }).filter((entry) => Number(entry.resource.id) === Number(resourceId))
      .map((entry) => ({ lineId: entry.lineId, amount: round2(entry.eveningCredit + entry.componentAmount) }));
  }

  return {
    eveningNeed, eveningLines, getSchedulingPayload, getFreeSlots, validateBlocks, lockedMove, soldSchedulableResources, stayBounds,
    storedSupplements,
  };
}

module.exports = { create: createModel, eachDate };
