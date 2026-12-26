/**
 * The orders the arrival SAS collects, and their changes (specs/guest-app/guest-app.md rules 71, 87, 88): what a stay ordered in the app before its
 * arrival, ready to render under the SAS step « Commandes Mon séjour », and the amendment of an unpaid one before it is collected. The money
 * and the fiche stay the core's: an order's lines are lines of the stay (`orderRef = order:<id>:<n>`), an edit is the sale service's
 * `removeLine` and a new `sell` of what is kept (`pricing-components.md` rules 13, 25, 27); this file judges what only the plugin knows —
 * the article's bounds, the stock, the order's own snapshot and journal.
 *
 *   dataFor(reservationId)                      → `pluginData['guest-app'].ordersAtArrival` of the SAS, or null (no step: no order, or the
 *                                               arrival complement is collected)
 *   POST /api/guest-app/orders/:id/amend        `{ lines?, removeSessions?, removeOrder? }`
 *                                               → 200 `{ order, ordersAtArrival }`; 409 ORDER_PAID_READ_ONLY / ORDER_NOT_EDITABLE /
 *                                               OUT_OF_STOCK / ITEM_MAX_QUANTITY / the sale's own; 403 outside the reception's day
 */

const sdk = require('../../sdk');
const labels = require('../orderLabels');
const { parisDate } = require('../currentStay');
const { isObject } = require('./inputShape');

const { isReceptionOnly } = sdk.coreModule('roles');
const { sasLockReason } = sdk.coreModule('sasEditWindow');
const { roundMoney: round2 } = sdk.coreModule('money');

const ORDER_SALE_SOURCE = 'shop';

const WORDS = Object.freeze({
  paidByCard: 'Payée',
  free: 'Offert',
  dueOnArrival: 'À régler',
  notEditable: 'Commande non modifiable.',
  onTheFiche: 'Petit déjeuner compris dans la ligne du séjour : à retirer sur la fiche.',
  supplementWhole: 'Supplément soirée : retirer le bain entier, ou modifier sur la fiche.',
  onTheSessionFiche: 'Commande d’une séance : à modifier sur la fiche du passage.',
  paidReadOnly: 'Commande payée par carte : non modifiable ici.',
  invalid: 'Modification invalide.',
  outsideScope: 'Modification impossible hors du jour d’arrivée.',
  outOfStock: (left) => `Plus que ${left} en stock.`,
  maxQuantity: (max, title) => `${max} au plus pour « ${title} ».`,
  offered: 'offerte',
  summary: (count, toCollect, paid) => `${count} commande${count > 1 ? 's' : ''}${toCollect ? ` · ${toCollect} à percevoir` : ''}${paid ? ` · ${paid} payés par carte` : ''}`,
  cardNoRefund: 'Payée par carte : pas de remboursement.',
  recapNote: (amount) => `Commandes Mon séjour : ${amount} (dans le complément d’arrivée)`,
});

const fail = (res, status, code, error, extra = {}) => res.status(status).json({ error, code, ...extra });

// One namespace per kind: a resource keyed by its id never meets an option of the same id (audit item 10).
const KEY_PREFIX = Object.freeze({ resource: 'res', breakfast: 'brk' });
const lineKeyOf = (line) => `${KEY_PREFIX[line.kind] || 'opt'}:${Number(line.id)}`;

// « 2 × Petit déjeuner » for an article sold by the unit, the bare title for a bath (its hours are the delivery).
const summaryOf = (line) => (line.kind === 'option' ? `${Number(line.quantity)} × ${line.title}` : line.title);

function buildArrivalOrdersController({
  db, orders, stays, stayLines, shop, stock, alertStock, sale, now, bookingOf = () => null,
}) {
  const standing = (order) => ['confirmed', 'delivered'].includes(order.status);
  // Rule 103 — a 0 € order (the free bath hour) is an unpaid order like any other for the SAS: nothing to settle, editable and removable.
  const unpaid = (order) => ['note', 'none'].includes(order.payment) && standing(order);

  /**
   * Rule 110 a (owner, 2026-11-16) — the stay is live, its arrival is not validated (not marked, SAS not committed) and its complement is not
   * collected, whatever the hour: a guest who arrives after the check-in time still has the order changed at the door. Never after the
   * stay's departure day (owner, 2026-11-16, loop t2): an arrival never validated does not keep the order open once the stay is over.
   */
  const pastDeparture = (reservationId) => {
    const stay = stays().byId(reservationId);
    return Boolean(stay && stay.endDate) && parisDate(now()) > String(stay.endDate);
  };
  // Loop t4 A4-1 — the core's judge (`extraSale.arrivalOpenAt`) is the one the sale refuses by: a kept false start reads the order read-only.
  // Loop t5 S5-6 — and its reading of the validation is the stay clock's (a box ticked before the arrival day closes nothing), never the raw marks.
  const editableStay = (reservationId) => sale().arrivalOpenAt(reservationId, now())
    && stays().arrivalComplementState(reservationId) !== 'collected'
    && !pastDeparture(reservationId);

  /** The article's own per-order bound (rules 37, 37quater): `maxQuantity` of what the shop sells, else what the order holds. */
  function boundOf(line, sold, stay) {
    const found = sold.find((s) => s.kind === line.kind && Number(s.row.id) === Number(line.id));
    if (!found) return Number(line.quantity);
    // The order's own linen line already serves its persons: they are given back to what is left (rule 130).
    return shop.quantityBoundOf(found.personsLeft == null ? found : { ...found, personsLeft: found.personsLeft + Number(line.quantity) }, stay);
  }

  /** What the stock still allows beside the units the order already holds; Infinity for an article that is not tracked. */
  function stockCapOf(line, stocks) {
    const state = stocks.get(`${line.kind}:${Number(line.id)}`);
    return state ? Number(line.quantity) + Math.max(0, Number(state.left) || 0) : Infinity;
  }

  const maxQuantityOf = (line, sold, stocks, stay) => Math.min(boundOf(line, sold, stay), stockCapOf(line, stocks));
  // The order's bath placed some sessions on hours the stay held: its own line carries fewer sessions than the order (guest-app rule 82).
  const onHeldHours = (line, own) => line.kind === 'resource' && Boolean(own) && Number(own.sessionCount || 0) < (line.sessions || []).length;

  /** The order's snapshot lines that became a line of their own on the fiche, with that line (a breakfast merged into the stay's own has none). */
  function storedLineOf(order, line, stored) {
    if (line.kind === 'breakfast') return null;
    const taken = stored.filter((s) => s.orderId === Number(order.id));
    const wanted = line.kind === 'resource' ? 'resource' : 'option';
    return taken.find((s) => s.kind === wanted && s.articleId === Number(line.id) && !s.claimed) || null;
  }

  /** One row per article (rule 71): the server's words for the quantity, the unit price and the amount. */
  function lineView(order, line, { editable, sold, stocks, stored, stay }) {
    const key = lineKeyOf(line);
    const quantity = line.kind === 'option' ? Number(line.quantity) : 1;
    const free = line.kind === 'resource' && Number(line.total) === 0;
    const detail = line.kind === 'resource'
      ? [labels.unitLabel(line), free ? WORDS.offered : null].filter(Boolean).join(' · ')
      : labels.unitLabel(line);
    const own = storedLineOf(order, line, stored);
    if (own) own.claimed = true;
    // Loop t1 AG-3 — sessions placed on hours the stay already held sit on the stay's own line: the SAS cannot take them off it, so it offers no change.
    const canEdit = editable && Boolean(own) && !onHeldHours(line, own);
    return {
      key,
      label: line.title,
      quantity,
      unitLabel: detail,
      amountLabel: labels.priceLabel(line.total),
      editable: canEdit && line.kind === 'option',
      removable: canEdit,
      maxQuantity: canEdit && line.kind === 'option' ? maxQuantityOf(line, sold, stocks, stay) : quantity,
    };
  }

  function orderView(order, { editable, sold, stocks, stored, stay }) {
    const paid = order.payment === 'card';
    const rows = stored.map((s) => ({ ...s, claimed: false }));
    return {
      id: order.id,
      number: order.id,
      deliveryLabel: order.deliverAt ? labels.momentLabel(order.deliverAt) : null,
      statusLabel: paid ? WORDS.paidByCard : (order.payment === 'none' ? WORDS.free : WORDS.dueOnArrival),
      paid,
      // specs/sas/arrival-sas-rework.md rule 10 — the items in one comma-separated line; an offered line is not listed.
      itemsLabel: order.lines.filter((l) => Number(l.total) > 0).map(summaryOf).join(', '),
      cancellable: true,
      cancelWarning: paid ? WORDS.cardNoRefund : null,
      editable: editable && unpaid(order),
      totalLabel: labels.priceLabel(order.total),
      lines: order.lines.map((line) => lineView(order, line, { editable: editable && unpaid(order), sold, stocks, stored: rows, stay })),
    };
  }

  /**
   * Rule 71 — the step's payload, or null when there is nothing to show: the stay holds no order taken before its arrival, or its arrival
   * complement is already collected (the SAS never names what was collected). `changed`: the fiche's lines were lowered since the orders
   * (Σ of the unpaid snapshots above what the arrival complement now asks).
   */
  function dataFor(reservationId) {
    // Rule 9 — only what the guest ordered and still owes or paid: a 0 € order (an offered bath, a gift) is not listed.
    const list = orders().atArrivalFor(reservationId).filter((order) => Number(order.total) > 0);
    if (!list.length) return null;
    if (stays().arrivalComplementState(reservationId) === 'collected') return null;
    const stay = stays().byId(reservationId);
    if (!stay) return null;
    const editable = editableStay(reservationId);
    const { sold } = shop.soldFor({ stay, lodging: { propertyId: stay.propertyId } });
    const stocks = stock().states(now(), stay.startDate);
    const stored = stayLines().orderLines(reservationId);
    const views = list.map((order) => orderView(order, { editable, sold, stocks, stored, stay }));
    const toCollect = round2(list.filter(unpaid).reduce((sum, o) => sum + Number(o.total), 0));
    const prepaid = round2(list.filter((o) => o.payment === 'card').reduce((sum, o) => sum + Number(o.total), 0));
    const complement = stays().arrivalComplementAmount(reservationId);
    return {
      orders: views,
      summaryLabel: WORDS.summary(views.length, toCollect > 0 ? labels.priceLabel(toCollect) : '', prepaid > 0 ? labels.priceLabel(prepaid) : ''),
      toCollect,
      toCollectLabel: labels.priceLabel(toCollect),
      paid: prepaid,
      paidLabel: prepaid > 0 ? labels.priceLabel(prepaid) : null,
      recapNote: toCollect > 0 ? WORDS.recapNote(labels.priceLabel(toCollect)) : null,
      changed: toCollect - complement >= 0.01,
    };
  }

  /** The request's shape: `{ lines: [{ key, quantity }], removeSessions: [{ resourceId, date, start }], removeOrder }`. */
  function inputError(body) {
    if (!isObject(body) || Object.keys(body).some((k) => !['lines', 'removeSessions', 'removeOrder'].includes(k))) return true;
    if (body.lines !== undefined && (!Array.isArray(body.lines) || body.lines.some((l) => !isObject(l) || typeof l.key !== 'string'
      || !Number.isInteger(l.quantity) || l.quantity < 0))) return true;
    if (body.removeSessions !== undefined && (!Array.isArray(body.removeSessions) || body.removeSessions.some((s) => !isObject(s)
      || !Number.isInteger(s.resourceId) || typeof s.date !== 'string' || typeof s.start !== 'string'))) return true;
    return body.removeOrder !== undefined && body.removeOrder !== true;
  }

  const minutes = (time) => {
    const [h, m] = String(time || '').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const hoursOf = (sessions) => round2((sessions || []).reduce((sum, s) => sum + Math.max(0, minutes(s.end) - minutes(s.start)), 0) / 60);

  /**
   * What each snapshot line becomes, and what the stay is told: `{ plan: [{ line, next, own }], changes }`, or the refusal of a bound or of the
   * stock. A line the request does not name stays as it is.
   */
  function changePlan(order, body, { sold, stocks, stored, stay }) {
    const asked = new Map((body.lines || []).map((l) => [l.key, l.quantity]));
    const changes = [];
    const claimed = stored.map((s) => ({ ...s, claimed: false }));
    const plan = [];
    for (const line of order.lines) {
      const key = lineKeyOf(line);
      const own = storedLineOf(order, line, claimed);
      if (own) own.claimed = true;
      if (body.removeOrder === true || asked.get(key) === 0) {
        changes.push(`${line.title} retiré`);
        plan.push({ line, own, next: null });
        continue;
      }
      if (line.kind === 'option') {
        const quantity = asked.has(key) ? asked.get(key) : Number(line.quantity);
        if (quantity > boundOf(line, sold, stay)) return { bound: { key, max: boundOf(line, sold, stay), title: line.title } };
        if (quantity > stockCapOf(line, stocks)) return { stock: { key, left: Math.max(0, stockCapOf(line, stocks) - Number(line.quantity)) } };
        if (quantity !== Number(line.quantity)) {
          changes.push(`${line.title} ${line.quantity} → ${quantity}`);
          plan.push({ line, own, next: { ...line, quantity } });
          continue;
        }
      }
      if (line.kind === 'resource') {
        const dropped = (body.removeSessions || []).filter((s) => Number(s.resourceId) === Number(line.id));
        const sessions = (line.sessions || []).filter((s) => !dropped.some((d) => d.date === s.date && d.start === s.start));
        if (sessions.length !== (line.sessions || []).length) {
          if (!sessions.length) {
            changes.push(`${line.title} retiré`);
            plan.push({ line, own, next: null });
            continue;
          }
          const count = line.sessions.length - sessions.length;
          changes.push(`${line.title} : ${count} séance${count > 1 ? 's' : ''} retirée${count > 1 ? 's' : ''}`);
          plan.push({ line, own, next: { ...line, sessions } });
          continue;
        }
      }
      plan.push({ line, own, next: line, unchanged: true });
    }
    return { plan, changes };
  }

  function who(req) {
    const user = req.user || {};
    return user.firstName || user.name || user.username || '';
  }

  const requestOf = (line) => (line.kind === 'resource'
    ? { articleRef: `resource:${line.id}`, quantity: hoursOf(line.sessions), sessions: line.sessions.map(({ date, start, end, equipment }) => ({ date, start, end, ...(equipment ? { equipment } : {}) })) }
    : { articleRef: `option:${line.id}`, quantity: line.quantity, ...(line.noFreeUnits ? { noFreeUnits: true } : {}) });

  /** `POST /api/guest-app/orders/:id/amend` — rule 87. */
  function amend(req, res) {
    const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const order = Number.isInteger(id) ? orders().findById(id) : null;
    if (!order) return fail(res, 404, 'ORDER_NOT_FOUND', 'Commande introuvable.');
    if (inputError(req.body)) return fail(res, 400, 'INVALID_INPUT', WORDS.invalid);
    const stay = stays().byId(order.reservationId);
    if (!stay || stay.kind !== 'reservation') return fail(res, 409, 'ORDER_NOT_EDITABLE', WORDS.notEditable);
    // Rule 87 — the reception only on the arrival day of a SAS not committed yet (reception-sas-today-only.md).
    if (isReceptionOnly(req.user)) {
      const row = stays().arrivalRow(order.reservationId);
      if (sasLockReason({
        stay, side: 'arrival', doneAt: row && row.arrivalSasDoneAt, now: now(),
      })) {
        return fail(res, 403, 'FORBIDDEN', WORDS.outsideScope);
      }
    }
    if (order.payment === 'card' || order.status === 'paid') return fail(res, 409, 'ORDER_PAID_READ_ONLY', WORDS.paidReadOnly);
    if (order.collectAt !== 'arrival' || !unpaid(order) || !editableStay(order.reservationId)) return fail(res, 409, 'ORDER_NOT_EDITABLE', WORDS.notEditable);
    const knownKeys = new Set(order.lines.map(lineKeyOf));
    if ((req.body.lines || []).some((l) => !knownKeys.has(l.key))) return fail(res, 400, 'INVALID_INPUT', WORDS.invalid);

    const { sold } = shop.soldFor({ stay, lodging: { propertyId: stay.propertyId } });
    const stocks = stock().states(now(), stay.startDate);
    const stored = stayLines().orderLines(order.reservationId);
    const changed = changePlan(order, req.body, { sold, stocks, stored, stay });
    if (changed.bound) return fail(res, 409, 'ITEM_MAX_QUANTITY', WORDS.maxQuantity(changed.bound.max, changed.bound.title), { itemKey: changed.bound.key, max: changed.bound.max });
    if (changed.stock) return fail(res, 409, 'OUT_OF_STOCK', WORDS.outOfStock(changed.stock.left), { itemKey: changed.stock.key, left: changed.stock.left });
    // A line that is no line of its own (a breakfast merged into the stay's own) is edited on the fiche, never from here; nor a bath placed on held hours (AG-3).
    if (changed.plan.some((step) => !step.unchanged && (!step.own || onHeldHours(step.line, step.own)))) return fail(res, 409, 'ORDER_NOT_EDITABLE', WORDS.notEditable);
    // Loop t1 AG-1 (rules 83, 87) — the order's evening supplement goes with its bath: removed with the bath line; a bath that keeps some sessions keeps
    // the supplement only whole, so taking one session of a supplemented bath off is the fiche's. Loop t3 A3-1 — the supplement of THAT bath, read by
    // its stable key (`evening:resource:<id>`, loop t2 N-6) or, written before the key, by its words: another bath of the order keeps its own.
    const supplementsOf = (bath) => stored.filter((s) => s.kind === 'custom' && s.orderId === Number(order.id) && (s.fulfilmentRef
      ? s.fulfilmentRef === `evening:resource:${Number(bath.id)}`
      : s.description === `${bath.title} — supplément soirée`));
    const bathChanged = changed.plan.filter((step) => !step.unchanged && step.line.kind === 'resource');
    if (bathChanged.some((step) => step.next && supplementsOf(step.line).length)) return fail(res, 409, 'ORDER_NOT_EDITABLE', WORDS.supplementWhole);
    const supplements = bathChanged.flatMap((step) => supplementsOf(step.line));
    const dropSupplements = supplements.length > 0;

    const at = now();
    let written = null;
    let refused = null;
    const REFUSED = Symbol('amend-refused');
    try {
      db().transaction(() => {
        const kept = [];
        let round = 0;
        for (const step of changed.plan) {
          if (step.unchanged) { kept.push(step.line); continue; }
          const removed = sale().removeLine(order.reservationId, step.own.ref, { now: at, actor: who(req) || null });
          if (removed.status !== 200) { refused = removed; throw REFUSED; }
          if (!step.next) continue;
          round += 1;
          const sold2 = sale().sell(order.reservationId, [requestOf(step.next)], {
            source: ORDER_SALE_SOURCE, now: at, atArrival: true, orderRef: `order:${order.id}:${100 + stored.length + round}`,
            history: { field: 'guestOrderAmended', label: 'Commande client modifiée', from: null, to: `Commande client #${order.id} : ${step.next.title} remplacé` },
          });
          if (sold2.status !== 200) { refused = sold2; throw REFUSED; }
          const totalCents = sold2.lines.reduce((sum, l) => sum + l.totalCents, 0);
          kept.push({ ...step.next, total: round2(totalCents / 100) });
        }
        if (dropSupplements) {
          for (const supplement of supplements) {
            const removed = sale().removeLine(order.reservationId, supplement.ref, { now: at, actor: who(req) || null });
            if (removed.status !== 200) { refused = removed; throw REFUSED; }
          }
          changed.changes.push('supplément soirée retiré');
        }
        const total = round2(kept.reduce((sum, l) => sum + Number(l.total || 0), 0));
        const text = `Commande client #${order.id} modifiée à l’arrivée : ${changed.changes.join(', ') || 'sans changement'}${who(req) ? ` (${who(req)})` : ''}`;
        sdk.core.reservations.addHistory(db(), order.reservationId, 'update', [{ field: 'guestOrderAmended', label: 'Commande client modifiée', from: null, to: text }]);
        written = orders().amend(order.id, {
          lines: kept, total, entry: { at: at.toISOString(), by: who(req) || null, changes: changed.changes }, now: at,
        });
        if (!written) throw new Error('guest order not amendable');
      })();
    } catch (err) {
      if (err !== REFUSED) throw err;
    }
    if (refused) {
      const body = refused.body || {};
      if (body.code === 'ORDER_PERSONS_EXCEEDED') return fail(res, 409, body.code, body.error, { key: body.key, left: body.left });
      return fail(res, refused.status || 409, body.code || 'ORDER_NOT_EDITABLE', body.error || WORDS.notEditable);
    }
    alertStock(stock().reconcile(order.reservationId, parisDate(at)));
    const after = shop.soldFor({ stay, lodging: { propertyId: stay.propertyId } });
    return res.json({
      order: orderView(written, {
        editable: editableStay(order.reservationId), sold: after.sold, stocks: stock().states(now(), stay.startDate), stored: stayLines().orderLines(order.reservationId),
      }),
      ordersAtArrival: dataFor(order.reservationId),
    });
  }

  /**
   * specs/guest-app/guest-app-bath-session-access.md rule 21 — an order of « Mon bain » has its lines on the booking: while the booking stands, it is changed (and a card payment refunded)
   * on the fiche, never cancelled here; once the booking is gone nothing is left to change, so the staff may withdraw the order — a card order already paid still refuses.
   */
  function cancelOfSession(req, res, order) {
    if (bookingOf(order.resourceBookingId)) return fail(res, 409, 'ORDER_ON_FICHE', WORDS.onTheSessionFiche);
    if (order.payment === 'card' && order.paidAt) return fail(res, 409, 'ORDER_PAID_BY_CARD', WORDS.paidReadOnly);
    const cancelled = orders().cancelByOperator(order.id, { now: now() });
    if (!cancelled) return fail(res, 409, 'ORDER_NOT_EDITABLE', WORDS.notEditable);
    return res.json({ order: { id: cancelled.id, status: cancelled.status, cancelReason: cancelled.cancelReason }, refunded: false });
  }

  /**
   * `POST /api/guest-app/orders/:id/cancel` — specs/sas/arrival-sas-rework.md rule 11. The operator cancels any standing order. On the note: its lines leave the
   * fiche, so the amount leaves the complement it was in. Paid by card: cancelled for the kitchen only, NO refund, and the sale stays in the books (the lines stay).
   */
  function cancel(req, res) {
    const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const order = Number.isInteger(id) ? orders().findById(id) : null;
    if (!order) return fail(res, 404, 'ORDER_NOT_FOUND', 'Commande introuvable.');
    if (order.resourceBookingId) return cancelOfSession(req, res, order);
    const stay = stays().byId(order.reservationId);
    if (isReceptionOnly(req.user)) {
      const row = stay ? stays().arrivalRow(order.reservationId) : null;
      if (!stay || sasLockReason({ stay, side: 'arrival', doneAt: row && row.arrivalSasDoneAt, now: now() })) return fail(res, 403, 'FORBIDDEN', WORDS.outsideScope);
    }
    if (!['confirmed', 'paid', 'delivered'].includes(order.status)) return fail(res, 409, 'ORDER_NOT_EDITABLE', WORDS.notEditable);
    const card = order.payment === 'card';
    // Review 2026-12-04 (rule 11) — an order on the note leaves its complement only through its own stored lines. A priced line that has none (a
    // breakfast merged into the stay's own line) cannot be taken off from here: cancelling the order would leave its amount billed. The fiche does it.
    if (!card) {
      const claimed = stayLines().orderLines(order.reservationId).map((s) => ({ ...s, claimed: false }));
      const orphan = order.lines.some((line) => {
        if (!(Number(line.total) > 0)) return false;
        const own = storedLineOf(order, line, claimed);
        if (own) own.claimed = true;
        return !own;
      });
      if (orphan) return fail(res, 409, 'ORDER_NOT_EDITABLE', WORDS.onTheFiche);
    }
    const at = now();
    let cancelled = null;
    let refused = null;
    const REFUSED = Symbol('cancel-refused');
    try {
      db().transaction(() => {
        if (!card) {
          for (const stored of stayLines().orderLines(order.reservationId).filter((l) => l.orderId === Number(order.id))) {
            const removed = sale().removeLine(order.reservationId, stored.ref, { now: at, actor: who(req) || null });
            if (removed.status !== 200) { refused = removed; throw REFUSED; }
          }
        }
        const text = `Commande client #${order.id} annulée${card ? ' (payée par carte, sans remboursement)' : ''}${who(req) ? ` (${who(req)})` : ''}`;
        sdk.core.reservations.addHistory(db(), order.reservationId, 'update', [{ field: 'guestOrderCancelled', label: 'Commande client annulée', from: null, to: text }]);
        cancelled = orders().cancelByOperator(order.id, { now: at });
        if (!cancelled) throw new Error('guest order not cancellable');
      })();
    } catch (err) {
      if (err !== REFUSED) throw err;
    }
    if (refused) {
      const body = refused.body || {};
      return fail(res, refused.status || 409, body.code || 'ORDER_NOT_EDITABLE', body.error || WORDS.notEditable);
    }
    alertStock(stock().reconcile(order.reservationId, parisDate(at)));
    return res.json({ order: { id: cancelled.id, status: cancelled.status, cancelReason: cancelled.cancelReason }, refunded: false, ordersAtArrival: dataFor(order.reservationId) });
  }

  return { dataFor, amend, cancel };
}

module.exports = { buildArrivalOrdersController };
