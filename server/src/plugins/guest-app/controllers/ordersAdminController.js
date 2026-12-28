/**
 * The staff's side of the guest orders (specs/guest-app/guest-app.md rules 41bis, 43, 45): the « Commandes clients » page and the
 * planning's « Commande client » cards, both ready to render, and « Marquer livrée ». Admin and reception (the
 * reception prepares and delivers).
 *
 *   GET  /api/guest-app/orders?status=todo|all        rule 45 — by delivery time; « À préparer » by default
 *   POST /api/guest-app/orders/:id/delivered          rule 45 — `{ status: 'delivered' }`
 *   GET  /api/guest-app/planning/order-cards?from&to[&propertyId]  rule 43 — the cards of each planning day
 *   GET  /api/guest-app/orders/recent                 rule 44bis — the orders that pushed in the last 24 hours (the home's card)
 */

const sdk = require('../../sdk');
const labels = require('../orderLabels');
const { stayLodgingName } = require('../stayNaming');
const { parisDate } = require('../currentStay');
const { outsideStay } = require('../serviceHours');

const { checkPlanningRange } = sdk.coreModule('planningDateRange');
const { wallClockToDate } = sdk.coreModule('stayWindow');

const DAY_MS = 24 * 60 * 60 * 1000;
// « Toutes » reads the last month: the page is about what is being prepared, not the archive.
const ALL_SINCE_DAYS = 30;

const PAYMENT_LABELS = Object.freeze({ card: 'Carte', note: 'Sur la note', none: 'Offerte' });
// Rules 72, 73, 75 — an order taken before the arrival is settled at the arrival; its stay may be gone or moved.
const ARRIVAL_PAYMENT_LABEL = 'À régler à l’arrivée';
const STAY_CANCELLED_LABEL = 'Séjour annulé';
const REFUNDED_LABEL = 'Remboursée';
const OUTSIDE_STAY_LABEL = 'Hors des dates du séjour : à replanifier';
// Audit item 12 — an order that will never be collected (cancelled, its stay gone) owes nothing: it never reads « À régler à l'arrivée ».
const NOTHING_TO_COLLECT_LABEL = 'Rien à percevoir';
const paymentLabelOf = (order, { gone = false } = {}) => {
  if (order.payment === 'note' && (order.status === 'cancelled' || (gone && ['confirmed', 'paid'].includes(order.status)))) return NOTHING_TO_COLLECT_LABEL;
  return order.collectAt === 'arrival' && order.payment === 'note' ? ARRIVAL_PAYMENT_LABEL : (PAYMENT_LABELS[order.payment] || order.payment);
};
const STAFF_STATUS = Object.freeze({
  awaiting_payment: 'En attente de paiement', confirmed: 'À préparer', paid: 'À préparer', delivered: 'Livrée',
  expired: 'Expirée', abandoned: 'Abandonnée', paid_conflict: 'Payée · à rembourser', cancelled: 'Annulée',
});

const isPickup = (order) => order.fulfilment === 'pickup';
// Rule 41bis — pickup mode only changes the words: « à retirer », and the check reads « Retirée ».
const FULFILMENT_LABELS = Object.freeze({ delivery: 'Livraison au logement', pickup: 'À retirer' });
const doneLabel = (order) => (isPickup(order) ? 'Retirée' : 'Livrée');
const markLabel = (order) => (isPickup(order) ? 'Marquer retirée' : 'Marquer livrée');

const addDays = (ymd, days) => new Date(Date.parse(`${ymd}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// Rule 110 b reading (owner, 2026-11-16, loop t2 AG2-2) — the order's lines given back from the cancellation's refund dialog.
const coreGivenBack = (order) => sdk.coreModule('refundGivenBack').refGivenBack(order.reservationId, `order:${Number(order.id)}:`);

function buildOrdersAdminController({
  orders, stays, lodgings, now, givenBack = coreGivenBack, bookingOf = () => null, settleGoneSessions = () => [],
}) {
  const lodgingNames = new Map();
  const lodgingName = (propertyId) => {
    if (!lodgingNames.has(propertyId)) {
      const lodging = lodgings().get(propertyId);
      lodgingNames.set(propertyId, lodging ? lodging.name : '');
    }
    return lodgingNames.get(propertyId);
  };
  // Composed-stay-guest-lifecycle rule 2 — a composed stay is listed under the stay's name (« Le domaine »), not its lead property's.
  const stayNameOf = (stay) => stayLodgingName(stay, lodgingName(stay.propertyId));

  const isGone = (stay) => !stay || stay.kind !== 'reservation';

  // Rules 72, 88 — a cancelled order of a stay gone reads « Séjour annulé »; one that was paid by card is « Payée · à rembourser »,
  // and « Remboursée » once the cancellation's refund dialog gave its lines back (rule 110 b reading of 2026-11-16).
  function statusLabelOf(order, { gone, standing }) {
    if (order.status === 'cancelled') {
      if (order.cancelReason === 'stay') {
        if (!(order.payment === 'card' && order.paidAt)) return STAY_CANCELLED_LABEL;
        return givenBack(order) ? REFUNDED_LABEL : 'Payée · à rembourser';
      }
      return STAFF_STATUS.cancelled;
    }
    if (gone && standing) return STAY_CANCELLED_LABEL;
    return order.status === 'delivered' ? doneLabel(order) : (STAFF_STATUS[order.status] || order.status);
  }

  /**
   * specs/guest-app/guest-app-bath-session-access.md rule 21 — an order of « Mon bain » names its session in place of the lodging (« Bain · 19:00–21:00 »), the booking's first name for
   * the guest, and says « Hors séance » when its delivery time falls outside the booking's hours now (no automatic move).
   */
  function sessionOf(order) {
    if (!order.resourceBookingId) return null;
    const booking = bookingOf(order.resourceBookingId);
    if (!booking) return { gone: true, lodging: 'Séance supprimée', guest: '' };
    const at = order.deliverAt ? Date.parse(order.deliverAt) : null;
    const start = wallClockToDate(booking.date, booking.start).getTime();
    const end = wallClockToDate(booking.date, booking.end).getTime();
    return {
      gone: false, lodging: `${booking.resourceName} · ${booking.start}–${booking.end}`, guest: booking.firstName, outside: at !== null && (at < start || at >= end),
    };
  }

  function rowOf(order) {
    const session = sessionOf(order);
    const found = stays().byId(order.reservationId);
    const stay = found || {};
    const guest = session ? session.guest : [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' ');
    const gone = session ? session.gone : isGone(found);
    const standing = ['confirmed', 'paid'].includes(order.status);
    const outside = !gone && standing && (session ? session.outside : outsideStay(order, stay));
    return {
      id: order.id,
      reservationId: order.reservationId,
      ...(order.resourceBookingId ? { resourceBookingId: order.resourceBookingId } : {}),
      lodging: session ? session.lodging : stayNameOf(stay),
      guest,
      lines: order.lines.map((l) => ({ label: labels.lineLabel(l), total: l.total, totalLabel: labels.priceLabel(l.total) })),
      deliverAt: order.deliverAt,
      deliverLabel: order.deliverAt ? `${isPickup(order) ? 'À retirer ' : ''}${labels.momentLabel(order.deliverAt)}` : null,
      fulfilment: isPickup(order) ? 'pickup' : 'delivery',
      fulfilmentLabel: FULFILMENT_LABELS[isPickup(order) ? 'pickup' : 'delivery'],
      ...(isPickup(order) && order.pickupPlace ? { pickupPlace: order.pickupPlace } : {}),
      payment: order.payment,
      paymentLabel: paymentLabelOf(order, { gone }),
      collectAt: order.collectAt === 'arrival' ? 'arrival' : 'departure',
      status: order.status,
      statusLabel: statusLabelOf(order, { gone, standing }),
      ...(gone && standing ? { stayCancelled: true } : {}),
      ...(outside ? { outsideStay: true, outsideStayLabel: session ? 'Hors séance : à replanifier' : OUTSIDE_STAY_LABEL } : {}),
      total: order.total,
      totalLabel: labels.priceLabel(order.total),
      canMarkDelivered: standing && !gone,
      // specs/sas/arrival-sas-rework.md rule 11 — the operator cancels any standing order; a card one is cancelled without refund.
      // An order of « Mon bain » is changed on the fiche « Passage », where its lines are the booking's own.
      // An order of a session still on the planning is changed on its fiche; one whose booking is gone has no fiche left, so the staff can withdraw it.
      canCancel: (session ? session.gone : !gone) && ['confirmed', 'paid', 'delivered'].includes(order.status),
      cancelWarning: order.payment === 'card' && order.paidAt ? 'Payée par carte : pas de remboursement.' : null,
      markLabel: markLabel(order),
    };
  }

  function list(req, res) {
    const status = req.query.status === undefined ? 'todo' : req.query.status;
    if (!['todo', 'all'].includes(status)) return res.status(400).json({ error: 'Filtre inconnu.' });
    lodgingNames.clear();
    settleGoneSessions();
    const all = status === 'all';
    const at = now();
    const from = all ? new Date(at.getTime() - ALL_SINCE_DAYS * DAY_MS).toISOString() : null;
    return res.json({ orders: orders().listForStaff({ all, from, today: parisDate(at) }).map(rowOf) });
  }

  function delivered(req, res) {
    const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
    const order = Number.isInteger(id) ? orders().findById(id) : null;
    if (!order) return res.status(404).json({ error: 'Commande introuvable' });
    if (order.status === 'delivered') return res.json({ status: 'delivered' });
    const moved = orders().markDelivered(id, { now: now(), userId: req.user && req.user.id });
    if (!moved) return res.status(409).json({ error: 'Cette commande n’est pas à livrer.', code: 'ORDER_NOT_DELIVERABLE' });
    return res.json({ status: 'delivered' });
  }

  /**
   * Rule 43 — a « Commande client » card on the planning day of `deliverAt`, with what the staff prepares (the lines
   * flagged `needsStaff` when ordered): a self-service article is not prepared, the breakfast has its own card
   * (rule 27bis) and the bath its sessions on the resource planning (rule 30), so an order holding nothing else has
   * no card.
   */
  function planningCards(req, res) {
    const { from, to } = req.query;
    const propertyId = Number(req.query.propertyId) > 0 ? Number(req.query.propertyId) : null;
    const refused = checkPlanningRange(from, to);
    if (refused) return res.status(refused.status).json({ error: refused.message, code: refused.error });
    lodgingNames.clear();
    const start = wallClockToDate(from, '00:00').toISOString();
    const end = wallClockToDate(addDays(to, 1), '00:00').toISOString();
    const byDay = new Map();
    orders().deliveriesBetween(start, end).forEach((order) => {
      const prepared = order.lines.filter((l) => l.kind === 'option' && l.needsStaff === true);
      if (!prepared.length) return;
      const { date, time } = labels.parisMoment(order.deliverAt);
      const stay = stays().byId(order.reservationId) || {};
      const session = sessionOf(order);
      // Rule 12 of planning-two-views: an order of a stay of another property goes; a session's order has no property and stays.
      if (propertyId && !session && stay.propertyId != null && Number(stay.propertyId) !== propertyId) return;
      if (!byDay.has(date)) byDay.set(date, []);
      byDay.get(date).push({
        orderId: order.id,
        reservationId: order.reservationId,
        time,
        timeLabel: `${isPickup(order) ? 'À retirer ' : ''}${labels.timeLabel(time)}`,
        lodging: session ? session.lodging : stayNameOf(stay),
        guest: session ? session.guest : [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' '),
        lines: prepared.map((l) => labels.lineLabel(l)),
        paymentLabel: paymentLabelOf(order, { gone: session ? session.gone : isGone(stays().byId(order.reservationId)) }),
        ...(order.status !== 'delivered' && (session ? session.outside : outsideStay(order, stay)) ? { outsideStay: true, outsideStayLabel: session ? 'Hors séance : à replanifier' : OUTSIDE_STAY_LABEL } : {}),
        delivered: order.status === 'delivered',
        fulfilment: isPickup(order) ? 'pickup' : 'delivery',
        doneLabel: doneLabel(order),
      });
    });
    return res.json({ days: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, cards]) => ({ date, cards })) });
  }

  /** Rule 44bis — the home's « Commandes clients » card: what the push of each order of the last 24 hours said, and the page it opens. Never throws into the home. */
  function recent(req, res) {
    try {
      lodgingNames.clear();
      const at = now();
      const alerts = orders().pushedSince(new Date(at.getTime() - DAY_MS).toISOString()).map((order) => {
        const session = sessionOf(order);
        const stay = stays().byId(order.reservationId) || {};
        // The bath's own push reads « à régler sur place » for a note.
        const lines = labels.pushLines(order, { now: at });
        return {
          key: `guest-order:${order.id}`,
          to: labels.staffTarget(order, { conflict: order.status === 'paid_conflict' }),
          clientName: session ? session.guest : [stay.clientFirstName, stay.clientLastName].filter(Boolean).join(' '),
          propertyName: session ? session.lodging : stayNameOf(stay),
          linesLabel: session ? lines.replace('(sur la note)', '(à régler sur place)') : lines,
          createdAt: order.pushedAt,
        };
      });
      return res.json({ alerts });
    } catch {
      return res.json({ alerts: [] });
    }
  }

  return { list, delivered, planningCards, recent };
}

/** Rule 44bis — the home's subject, from the card's own payload: information only, never pinned. */
function summarizeRecent(payload) {
  const count = Array.isArray(payload && payload.alerts) ? payload.alerts.length : 0;
  return count ? { count, title: 'Commandes clients', detail: 'Sur les dernières 24 h', severity: 'info' } : null;
}

module.exports = { buildOrdersAdminController, summarizeRecent };
