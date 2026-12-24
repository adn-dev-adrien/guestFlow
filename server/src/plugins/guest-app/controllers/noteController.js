/**
 * « Ma note » — what the stay owes and has paid, and « Régler ma note » (specs/sas/arrival-sas-rework.md rules 14, 30-34, 36).
 *
 *   GET  /public/v1/guest/note      `{ due: { lines, total }, paid: { lines, total }, departure: { lines }, payable }`, every figure the server's
 *   POST /public/v1/guest/note/pay  `{ paymentUrl }` — a card link for exactly what `payable` says, once the arrival SAS is done
 *
 * The money lives in the core (`stayNoteSettlement`: what is payable, what a paid link settles); this file words it for the guest and keeps the
 * snapshot a link was minted for (`guest_note_payments`), so the paid effect settles those lines and no more.
 */

const sdk = require('../../sdk');
const labels = require('../orderLabels');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');

const publicHttp = sdk.coreModule('publicHttp');
const paymentProviders = sdk.coreModule('paymentProviders');
const { emailAmount } = sdk.coreModule('emailMoney');
const { roundMoney } = sdk.coreModule('money');
const { formatDateNumeric } = sdk.coreModule('dateFr');
const { notHonoured, partlyOwed } = sdk.coreModule('basketRefundOutcome');

const NOTE_SOURCE = 'guestNote';
const { ORDER_SOURCE } = require('./ordersController');
const { isPartyOrder } = require('../models/ordersModel');
const NOTE_REFUND_LABELS = Object.freeze({ refundOne: 'Note en ligne à rembourser', refundMany: 'Notes en ligne à rembourser' });

const TEXT = {
  fr: {
    arrivalComplement: 'Complément d’arrivée',
    note: (date) => `Note du ${date}`,
    cancelled: 'Annulée',
    title: (id) => `Note #${id}`,
  },
  en: {
    arrivalComplement: 'Arrival balance',
    note: (date) => `Bill of ${date}`,
    cancelled: 'Cancelled',
    title: (id) => `Bill #${id}`,
  },
};

const parseList = (text) => { try { const list = JSON.parse(text); return Array.isArray(list) ? list : []; } catch { return []; } };

function buildNoteController({
  db, orders, stays, payments, reservations = () => sdk.coreModule('reservationsModel'), settlement = () => sdk.coreModule('stayNoteSettlement'),
  notePayments, guestHost = () => null, now = () => new Date(),
}) {
  const money = (amount, lang) => emailAmount(amount, lang);
  const lineOf = (lang, label, amount, extra = {}) => ({
    label, amount, amountLabel: money(amount, lang), ...extra,
  });
  const itemsOf = (order) => order.lines.filter((l) => Number(l.total) > 0)
    .map((l) => (l.kind === 'option' ? `${Number(l.quantity)} × ${l.title}` : l.title)).join(', ');

  /** The page's payload for a stay. */
  function noteOf(stayId, lang = 'fr') {
    const T = TEXT[lang] || TEXT.fr;
    const model = reservations();
    const row = model.getByIdWithDetails(Number(stayId));
    const payable = settlement().payableOf(model, stayId);
    const due = [];
    if (payable.complement) {
      payable.complement.lines.forEach((l) => due.push(lineOf(lang, l.label, l.amount, { quantity: l.quantity })));
      if (!payable.complement.lines.length) due.push(lineOf(lang, T.arrivalComplement, payable.complement.amount));
    }
    payable.sales.forEach((l) => due.push(lineOf(lang, l.label, l.amount, { quantity: l.quantity })));
    const paid = [];
    const departure = [];
    const standing = orders().listForStay(stayId);
    standing.filter((o) => o.status === 'cancelled' && Number(o.total) > 0).forEach((o) => {
      const line = lineOf(lang, itemsOf(o), Number(o.total), { cancelled: true, cancelledLabel: T.cancelled });
      (o.payment === 'card' && o.paidAt ? paid : due).push(line);
    });
    // The travellers a card paid are the arrival complement paid, listed below: never twice.
    standing.filter((o) => ['paid', 'delivered'].includes(o.status) && o.payment === 'card' && Number(o.total) > 0 && !isPartyOrder(o)).forEach((o) => {
      paid.push(lineOf(lang, itemsOf(o), Number(o.total), { dateLabel: o.deliverAt ? labels.momentLabel(o.deliverAt, lang) : null }));
    });
    if (row) {
      const collected = Number(row.complementPaid || 0) === 1 || Number(row.complementPaidCash || 0) === 1;
      if (collected && Number(row.complementAmount) > 0) {
        paid.push(lineOf(lang, T.arrivalComplement, Number(row.complementAmount), { dateLabel: row.complementPaidDate ? formatDateNumeric(row.complementPaidDate) : null }));
      }
      // A paid card order already settled its own note (extraSale.settleCard): it is listed above as the order, never twice.
      parseList(row.midStaySettledNotes).filter((n) => n.source !== ORDER_SOURCE).forEach((n) => {
        paid.push(lineOf(lang, T.note(n.paidDate ? formatDateNumeric(n.paidDate) : ''), Number(n.total), { dateLabel: n.paidDate ? formatDateNumeric(n.paidDate) : null }));
      });
      if (Number(row.complementDeferredToCheckout || 0) === 1 && !collected && Number(row.complementAmount) > 0) {
        departure.push(lineOf(lang, T.arrivalComplement, Number(row.complementAmount)));
      }
    }
    const sum = (lines) => roundMoney(lines.filter((l) => !l.cancelled).reduce((total, l) => total + Number(l.amount), 0));
    return {
      due: { lines: due, total: sum(due), totalLabel: money(sum(due), lang) },
      paid: { lines: paid, total: sum(paid), totalLabel: money(sum(paid), lang) },
      departure: { lines: departure, total: sum(departure), totalLabel: money(sum(departure), lang) },
      payable: payable.total > 0 ? { amount: payable.total, amountLabel: money(payable.total, lang) } : null,
    };
  }

  // The return from the card page: an open link is read at the provider (every 10 s at most) so the page shows the payment without waiting for the poll.
  const refreshedAt = new Map();
  const REFRESH_MS = 10 * 1000;

  /** `GET /note`. */
  async function read(req, res) {
    const { stay } = req.guest;
    if (stay.demo) return publicHttp.ok(res, { due: { lines: [], total: 0, totalLabel: money(0, 'fr') }, paid: { lines: [], total: 0, totalLabel: money(0, 'fr') }, departure: { lines: [], total: 0, totalLabel: money(0, 'fr') }, payable: null });
    const at = now().getTime();
    for (const open of notePayments().openFor(stay.id)) {
      if (at - (refreshedAt.get(open.paymentLinkId) || -Infinity) < REFRESH_MS) continue;
      refreshedAt.set(open.paymentLinkId, at);
      try { await payments().refreshBasketLink(open.paymentLinkId); } catch { /* the poll reads it later */ }
    }
    return publicHttp.ok(res, noteOf(stay.id, languageOf(req, stay)));
  }

  /** What a link is minted for: the pending complement and the sales lines, by key. A line moving between them changes it though the total stays. */
  function snapshotOf(due) {
    return {
      complement: due.complement ? { amount: due.complement.amount, lines: due.complement.lines } : null,
      sales: due.sales.map((l) => ({ key: l.key, label: l.label, amount: l.amount })),
    };
  }

  /**
   * Withdraws the stay's open link at the provider: a cancelled or expired one can never be paid, so its record is closed (rule 34, 2026-12-09).
   * A provider error leaves the record open. → 'paid' when a link was paid meanwhile.
   */
  async function withdrawOpenLinks(stayId, { staleOnly = false } = {}) {
    const opens = notePayments().openFor(stayId);
    if (!opens.length) return null;
    const current = staleOnly ? JSON.stringify(snapshotOf(settlement().payableOf(reservations(), stayId))) : null;
    for (const open of opens) {
      if (staleOnly && JSON.stringify(open.snapshot) === current) continue;
      let status = null;
      try { status = await payments().withdrawBasketLink(open.paymentLinkId); } catch { status = null; }
      if (status === 'paid') return 'paid';
      if (status === 'cancelled' || status === 'expired') notePayments().markFailed(open.id);
    }
    return null;
  }

  /** A sale landed on the stay (rule 34): the amount an open link was minted for is stale, so it is withdrawn and the guest asks again. */
  async function sold({ reservationId } = {}) {
    if (!reservationId) return;
    try { await withdrawOpenLinks(Number(reservationId)); } catch { /* the next tap on « Régler » withdraws it */ }
  }

  /** The amount due moved without a sale (a line moved, a fiche saved — rule 34): an open link minted for another amount is withdrawn, one still right is kept. */
  async function changed({ reservationId } = {}) {
    if (!reservationId) return;
    try { await withdrawOpenLinks(Number(reservationId), { staleOnly: true }); } catch { /* the next tap on « Régler » withdraws it */ }
  }

  /** `POST /note/pay` — rules 31, 33. */
  async function pay(req, res) {
    const { stay } = req.guest;
    if (stay.demo || stay.kind !== 'reservation') return fail(res, refusal(409, 'NOTHING_DUE', 'nothingDue'));
    // One open link per stay (review 2026-12-04): a new tap withdraws the previous link, so two payments of the same note cannot both go through.
    // A link paid meanwhile is left to its paid effect: nothing new is minted.
    if (await withdrawOpenLinks(stay.id) === 'paid') return fail(res, refusal(409, 'NOTHING_DUE', 'nothingDue'));
    const due = settlement().payableOf(reservations(), stay.id);
    if (!(due.total > 0)) return fail(res, refusal(409, 'NOTHING_DUE', 'nothingDue'));
    if (!paymentProviders.active()) return fail(res, refusal(409, 'CARD_UNAVAILABLE', 'cardUnavailable'));
    const amountCents = settlement().toCents(due.total);
    const snapshot = snapshotOf(due);
    const record = notePayments().create({ reservationId: stay.id, amountCents, snapshot, now: now() });
    const host = guestHost();
    try {
      const lines = [
        ...(snapshot.complement ? [{ title: (TEXT.fr).arrivalComplement, amountCents: settlement().toCents(snapshot.complement.amount) }] : []),
        ...snapshot.sales.map((l) => ({ title: l.label, amountCents: settlement().toCents(l.amount) })),
      ];
      const link = await payments().basketLink(stay.id, {
        source: NOTE_SOURCE, ref: record.id, title: TEXT.fr.title(record.id), lines, carries: snapshot.complement ? ['complement'] : [],
      }, { redirectUrl: host ? `https://${host}/note` : null });
      notePayments().setLink(record.id, link.linkId, link.url);
      return publicHttp.ok(res, { paymentUrl: link.url });
    } catch (err) {
      notePayments().markFailed(record.id);
      return fail(res, refusal((err && err.httpStatus) || 502, (err && err.error) || 'PAYMENT_UNAVAILABLE', 'cardUnavailable'));
    }
  }

  /**
   * The note's side of its paid link (`ctx.paymentBasket`, rules 32, 35): the pending complement is collected by card, the sales become a
   * settled mid-stay note; what the stay no longer asks is owed back. Settled once.
   */
  function paid({ reservationId, ref, amountCents, paidDate, paidAt, providerPaymentId }) {
    const record = notePayments().findById(ref);
    if (!record || Number(record.reservationId) !== Number(reservationId) || !record.snapshot) return notHonoured('note introuvable');
    if (record.status === 'paid') return { effect: 'guest-note-already-settled' };
    if (!stays().byId(reservationId)) return notHonoured('séjour introuvable');
    const settled = settlement().settle(reservations(), db(), Number(reservationId), record.snapshot, {
      paidDate, source: NOTE_SOURCE, ref: String(record.id), reference: providerPaymentId,
    });
    notePayments().markPaid(record.id, paidAt || now().toISOString());
    const paidCents = Math.round(Number(amountCents) || 0);
    const owed = Math.max(0, paidCents - settled.settledCents);
    if (settled.settledCents === 0) return notHonoured('plus rien à régler sur la note');
    return owed > 0 ? partlyOwed('guest-note-paid', owed, 'la note a baissé avant le paiement') : { effect: 'guest-note-paid' };
  }

  return { read, pay, paid, noteOf, sold, changed };
}

module.exports = { buildNoteController, NOTE_SOURCE, NOTE_REFUND_LABELS };
