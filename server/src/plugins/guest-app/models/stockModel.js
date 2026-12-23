/**
 * The stock of the articles the app sells (specs/guest-app/guest-app.md rules 37bis-37quater): one count per article for the
 * whole estate, what the reservations have already taken from it, and what the unpaid card orders hold.
 *
 *   `guest_app_items.stockQuantity`  what is left in the cellar now — set at a restock, then moved by the counts;
 *   `guest_app_stock_counts`         what each reservation has taken of each article: a later reading moves the
 *                                    stock by the difference only, so an event read twice moves nothing.
 *
 * A reservation takes its lines on its arrival day (and at once for a line written later, which can only happen
 * once the stay has started): before its start date, cancelled, superseded or deleted it takes nothing, so what it
 * had taken goes back. An app order is a line on the fiche like any other, counted in its commit's transaction.
 * Only tracked articles are counted. The breakfast and the hourly resources have no stock (rules 27bis, 28).
 *
 * A factory: the plugin builds it on `ctx.db`, tests on an in-memory database.
 */

const HOURLY = 'per_hour';
const BREAKFAST = 'breakfast';

const sdk = require('../../sdk');
const { addDays, parisDate } = require('../currentStay');

const { dayReached } = sdk.coreModule('stayClock');
/** Rules 3bis-3ter of specs/emails/stay-app-from-booking.md — J-7 of the stay (00:00 Paris) is not reached yet. */
const FIRST_DAYS = 7;
const preOrderStay = (startDate, today) => Boolean(startDate) && !dayReached(addDays(String(startDate), -FIRST_DAYS), today);
const keyOf = (kind, id) => `${kind}:${Number(id)}`;

function parseLines(text) {
  try {
    const lines = JSON.parse(text);
    return Array.isArray(lines) ? lines : [];
  } catch {
    return [];
  }
}

/** The units of an order line on the stock: an option's or a non-hourly resource's quantity (a per-person one: its persons). */
function orderLineUnits(line) {
  if (!line || !['option', 'resource'].includes(line.kind)) return null;
  if (Array.isArray(line.sessions) && line.sessions.length) return null;
  const units = Number(line.quantity);
  return Number.isFinite(units) && units > 0 ? { key: keyOf(line.kind, line.id), units } : null;
}

function createStockModel(db) {
  const tracked = () => db.prepare('SELECT * FROM guest_app_items WHERE stockTracked = 1').all();
  const trackedRow = (kind, id) => db.prepare('SELECT * FROM guest_app_items WHERE kind = ? AND itemId = ? AND stockTracked = 1').get(kind, Number(id)) || null;
  // Rule 37bis — « En rupture » stops the app whatever the count says, even on an article whose stock is not followed.
  const limited = () => db.prepare('SELECT * FROM guest_app_items WHERE stockTracked = 1 OR soldOut = 1').all();
  const limitedRow = (kind, id) => db.prepare('SELECT * FROM guest_app_items WHERE kind = ? AND itemId = ? AND (stockTracked = 1 OR soldOut = 1)').get(kind, Number(id)) || null;

  /** Rule 37ter — the units held for the arrival day, by `kind:id` (an unpaid card order holds none, rule 35). */
  function heldByKey(at) {
    const held = new Map();
    const add = (row) => parseLines(row.linesJson).forEach((line) => {
      const units = orderLineUnits(line);
      if (units) held.set(units.key, (held.get(units.key) || 0) + units.units);
    });
    // Rule 74, amended by rule 3bis of stay-app-from-booking — only from J-7: an earlier order is a pre-order and holds nothing.
    // Rule 74 — an order taken before the arrival holds its units until the arrival day, when the sweep counts the line.
    db.prepare(`
      SELECT o.linesJson FROM guest_orders o JOIN read_reservations r ON r.id = o.reservationId
       WHERE o.collectAt = 'arrival' AND o.status IN ('confirmed', 'paid') AND r.kind = 'reservation' AND r.startDate > ? AND r.startDate <= ? AND o.linesJson NOT LIKE '%"kind":"arrivalTime"%'
    `).all(parisDate(at), addDays(parisDate(at), FIRST_DAYS)).forEach(add);
    return held;
  }

  function stateOf(row, held) {
    const quantity = Number(row.stockQuantity || 0);
    const holding = held.get(keyOf(row.kind, row.itemId)) || 0;
    const left = quantity - holding;
    const soldOut = Number(row.soldOut) === 1;
    return {
      kind: row.kind,
      id: Number(row.itemId),
      quantity,
      held: holding,
      left,
      soldOut,
      out: soldOut || left <= 0,
      alertBelow: row.stockAlertBelow === null || row.stockAlertBelow === undefined ? null : Number(row.stockAlertBelow),
      setAt: row.stockSetAt || null,
      setBy: row.stockSetBy || null,
    };
  }

  /** Rule 37quater — a tracked or « En rupture » article's stock now, or null when nothing limits it. */
  function state(kind, id, at) {
    const row = limitedRow(kind, id);
    return row ? stateOf(row, heldByKey(at)) : null;
  }

  /**
   * Every tracked or « En rupture » article's stock now, by `kind:id`. For a stay whose J-7 is not reached (`startDate`),
   * only the articles switched « En rupture »: the count is not judged before J-7 (rule 3ter).
   */
  function states(at, startDate) {
    const held = heldByKey(at);
    const preOrder = preOrderStay(startDate, parisDate(at));
    return new Map(limited().filter((row) => !preOrder || Number(row.soldOut) === 1).map((row) => [keyOf(row.kind, row.itemId), stateOf(row, held)]));
  }

  /**
   * Rules 3quater-3e — the pre-orders whose stay reached J-7 become ordinary: marked once, and told when what they
   * hold exceeds the stock. → [{ orderId, reservationId, startDate, short: [{ key, units }] }] for the short ones only.
   */
  function convertPreOrders(at) {
    return db.transaction(() => {
      const today = parisDate(at);
      const due = db.prepare(`
        SELECT o.id, o.reservationId, o.linesJson, r.startDate FROM guest_orders o JOIN read_reservations r ON r.id = o.reservationId
         WHERE o.preorderCheckedAt IS NULL AND o.collectAt = 'arrival' AND o.status IN ('confirmed', 'paid') AND r.kind = 'reservation'
           AND r.startDate > ? AND r.startDate <= ? AND o.linesJson NOT LIKE '%"kind":"arrivalTime"%' ORDER BY o.id
      `).all(today, addDays(today, FIRST_DAYS));
      const dueUnits = due.map((order) => unitsOfLines(parseLines(order.linesJson)));
      // What the other orders hold, then each pre-order's units added in turn: only the pre-orders past the stock are short.
      const held = heldByKey(at);
      dueUnits.forEach((units) => units.forEach((n, key) => held.set(key, (held.get(key) || 0) - n)));
      const quantities = new Map(tracked().map((row) => [keyOf(row.kind, row.itemId), Number(row.stockQuantity || 0)]));
      const mark = db.prepare('UPDATE guest_orders SET preorderCheckedAt = ? WHERE id = ?');
      return due.flatMap((order, i) => {
        mark.run(at.toISOString(), order.id);
        const short = [];
        dueUnits[i].forEach((units, key) => {
          if (!quantities.has(key)) return;
          held.set(key, (held.get(key) || 0) + units);
          if (quantities.get(key) - held.get(key) < 0) short.push({ key, units });
        });
        return short.length ? [{ orderId: order.id, reservationId: order.reservationId, startDate: order.startDate, short }] : [];
      });
    })();
  }

  /**
   * Rule 37ter — what the reservation takes of each tracked article today: its lines once its start date is
   * reached, nothing for a stay to come, cancelled, superseded or deleted.
   */
  function targetFor(reservationId, today, keys) {
    const target = new Map();
    const stay = db.prepare('SELECT kind, startDate FROM read_reservations WHERE id = ?').get(Number(reservationId));
    if (!stay || stay.kind !== 'reservation' || !dayReached(stay.startDate, today)) return target;
    // A per-person option is one line of the people it serves (`cardPersons`, else the party): its units are those people,
    // as an order line's quantity counts them (`orderLineUnits`).
    db.prepare(`
      SELECT ro.optionId AS id,
             SUM(CASE WHEN o.priceType = 'per_person'
                      THEN COALESCE(ro.quantity, 1) * COALESCE(ro.cardPersons, COALESCE(r.adults, 0) + COALESCE(r.teens, 0) + COALESCE(r.children, 0))
                      ELSE ro.quantity END) AS units
        FROM read_reservation_options ro
        JOIN read_options o ON o.id = ro.optionId
        JOIN read_reservations r ON r.id = ro.reservationId
       WHERE ro.reservationId = ? AND COALESCE(o.autoOptionType, '') <> ? GROUP BY ro.optionId
    `).all(Number(reservationId), BREAKFAST).forEach((r) => {
      if (keys.has(keyOf('option', r.id))) target.set(keyOf('option', r.id), Math.max(0, Math.round(Number(r.units) || 0)));
    });
    db.prepare(`
      SELECT rr.resourceId AS id, SUM(rr.quantity) AS units FROM read_reservation_resources rr
      JOIN read_resources r ON r.id = rr.resourceId
      WHERE rr.reservationId = ? AND r.priceType <> ? GROUP BY rr.resourceId
    `).all(Number(reservationId), HOURLY).forEach((r) => {
      if (keys.has(keyOf('resource', r.id))) target.set(keyOf('resource', r.id), Math.max(0, Math.round(Number(r.units) || 0)));
    });
    return target;
  }

  const countsOf = (reservationId) => new Map(db.prepare('SELECT kind, itemId, quantity FROM guest_app_stock_counts WHERE reservationId = ?')
    .all(Number(reservationId)).map((r) => [keyOf(r.kind, r.itemId), Number(r.quantity)]));

  const writeCount = db.prepare(`
    INSERT INTO guest_app_stock_counts (reservationId, kind, itemId, quantity) VALUES (@reservationId, @kind, @itemId, @quantity)
    ON CONFLICT (reservationId, kind, itemId) DO UPDATE SET quantity = excluded.quantity
  `);
  const moveStock = db.prepare('UPDATE guest_app_items SET stockQuantity = COALESCE(stockQuantity, 0) - ? WHERE kind = ? AND itemId = ? AND stockTracked = 1');

  /**
   * Rule 37ter — the reservation's counts brought to what it takes today; the stock moves by the difference.
   * → the `kind:id` of the articles that moved. Idempotent: a second reading moves nothing.
   */
  function reconcile(reservationId, today) {
    return db.transaction(() => {
      const keys = new Set(tracked().map((row) => keyOf(row.kind, row.itemId)));
      if (!keys.size) return [];
      const target = targetFor(reservationId, today, keys);
      const counted = countsOf(reservationId);
      const moved = [];
      keys.forEach((key) => {
        const want = target.get(key) || 0;
        const had = counted.get(key) || 0;
        if (want === had) return;
        const [kind, id] = key.split(':');
        moveStock.run(want - had, kind, Number(id));
        writeCount.run({ reservationId: Number(reservationId), kind, itemId: Number(id), quantity: want });
        moved.push(key);
      });
      return moved;
    })();
  }

  /** Rule 37ter — the stays in progress today, read by the arrival sweep. */
  function staysInProgress(today) {
    return db.prepare("SELECT id FROM read_reservations WHERE kind = 'reservation' AND startDate <= ? AND endDate >= ?").all(today, today).map((r) => Number(r.id));
  }

  /** The reservations that have taken something, whatever they are now: a cancelled one gives it back. */
  function countedReservations() {
    return db.prepare('SELECT DISTINCT reservationId FROM guest_app_stock_counts WHERE quantity <> 0').all().map((r) => Number(r.reservationId));
  }

  /**
   * Rule 37bis — a restock: « En stock » is what the cellar holds now. What the reservations took before is already
   * out of it, so their counts are brought to date without moving the stock again; the low / out pushes are re-armed.
   */
  function restock(kind, id, { quantity, by, at, today }) {
    return db.transaction(() => {
      const key = keyOf(kind, id);
      const keys = new Set([key]);
      const reservations = new Set([
        ...db.prepare(kind === 'option'
          ? 'SELECT DISTINCT reservationId AS id FROM read_reservation_options WHERE optionId = ?'
          : 'SELECT DISTINCT reservationId AS id FROM read_reservation_resources WHERE resourceId = ?').all(Number(id)).map((r) => Number(r.id)),
        ...db.prepare('SELECT reservationId AS id FROM guest_app_stock_counts WHERE kind = ? AND itemId = ?').all(kind, Number(id)).map((r) => Number(r.id)),
      ]);
      reservations.forEach((reservationId) => {
        writeCount.run({ reservationId, kind, itemId: Number(id), quantity: targetFor(reservationId, today, keys).get(key) || 0 });
      });
      db.prepare(`
        UPDATE guest_app_items SET stockQuantity = ?, stockSetQuantity = ?, stockSetAt = ?, stockSetBy = ?, stockLowPushedAt = NULL, stockOutPushedAt = NULL
         WHERE kind = ? AND itemId = ?
      `).run(Number(quantity), Number(quantity), at.toISOString(), by || null, kind, Number(id));
    })();
  }

  /**
   * Rule 37quater — the pushes now due on these articles: « Stock bas » once the threshold is reached, « épuisé »
   * once nothing is left, each once until the next restock. Marked sent here. → [{ key, kind: 'low' | 'out', left }]
   */
  function alertsDue(keys, at) {
    if (!keys.length) return [];
    const held = heldByKey(at);
    const due = [];
    keys.forEach((key) => {
      const [kind, id] = key.split(':');
      const row = trackedRow(kind, id);
      if (!row) return;
      const { left, alertBelow } = stateOf(row, held);
      if (left <= 0 && !row.stockOutPushedAt) {
        db.prepare('UPDATE guest_app_items SET stockOutPushedAt = ?, stockLowPushedAt = COALESCE(stockLowPushedAt, ?) WHERE kind = ? AND itemId = ?')
          .run(at.toISOString(), at.toISOString(), kind, Number(id));
        due.push({ key, kind: 'out', left });
      } else if (left > 0 && alertBelow !== null && left <= alertBelow && !row.stockLowPushedAt) {
        db.prepare('UPDATE guest_app_items SET stockLowPushedAt = ? WHERE kind = ? AND itemId = ?').run(at.toISOString(), kind, Number(id));
        due.push({ key, kind: 'low', left });
      }
    });
    return due;
  }

  /** The units an order's lines take of the tracked articles, by `kind:id`. */
  function unitsOfLines(lines) {
    const units = new Map();
    (lines || []).forEach((line) => {
      const u = orderLineUnits(line);
      if (u) units.set(u.key, (units.get(u.key) || 0) + u.units);
    });
    return units;
  }

  return {
    alertsDue, convertPreOrders, countedReservations, reconcile, restock, state, states, staysInProgress, unitsOfLines,
  };
}

module.exports = createStockModel;
module.exports.keyOf = keyOf;
module.exports.preOrderStay = preOrderStay;
