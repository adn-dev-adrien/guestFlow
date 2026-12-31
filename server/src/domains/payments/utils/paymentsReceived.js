/**
 * Reads of the online payments recorded on a stay, for the operator's notice and the home's « Paiements reçus » subject
 * (specs/payments/online-payment-notices.md rules 1, 5, 7). The sentences are written by `utils/paymentNotices.js`.
 *
 *   stayOfLink(database, link)           → the stay row (a devis link follows its devis to the stay it became), or null
 *   noticeOf(database, link)             → the operator's notice for a paid link, or null when no stay holds it
 *   listReceived(database)               → the last 24 hours' lines of the home subject, most recent first, the new bookings' own payments left out
 *   closesTheBalance(database, link)     → true for a balance link, and for the last échéance of a schedule
 */

const { paymentNotice, receivedLine } = require('./paymentNotices');
const paymentsReceivedModel = require('../models/paymentsReceivedModel');

const ANNOUNCED_TYPES = ['deposit', 'balance', 'full', 'installment', 'installment-deposit'];

function stayOfLink(database, link) {
  if (!link || link.saleRef || link.reservationId == null) return null;
  const own = paymentsReceivedModel.findStayById(database, Number(link.reservationId));
  if (!own) return null;
  const stay = own.kind === 'devis' && own.convertedReservationId
    ? paymentsReceivedModel.findStayById(database, Number(own.convertedReservationId)) : own;
  return stay && stay.kind === 'reservation' ? stay : null;
}

function noticeOf(database, link) {
  const stay = stayOfLink(database, link);
  return stay ? { stay, notice: paymentNotice({ type: link.type, amountCents: link.amountCents, stay }) } : null;
}

// specs/planning/dashboard-ical-new-reservations.md rule 17 — paid before or during the 24 hours the booking is listed in « Nouvelles
// réservations », whose status already says it. Both moments are stored in UTC, with or without a zone.
const DAY_MS = 24 * 60 * 60 * 1000;
const utcMs = (value) => Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${String(value).replace(' ', 'T')}Z`);
const saidByNewBooking = (link, stay) => utcMs(link.paidAt) < utcMs(stay.createdAt) + DAY_MS;

function listReceived(database) {
  const noteLinks = ` OR (type = 'complement' AND basketJson LIKE '%"source":"guestNote"%')`;
  const links = paymentsReceivedModel.listPaymentLinksByStatusAndType(database, ANNOUNCED_TYPES.map(() => '?').join(', '), noteLinks, ...ANNOUNCED_TYPES);
  return links.flatMap((link) => {
    const stay = stayOfLink(database, link);
    return stay && !saidByNewBooking(link, stay) ? [receivedLine({ type: link.type, amountCents: link.amountCents, stay, paidAt: link.paidAt })] : [];
  });
}

function closesTheBalance(database, link) {
  if (link.type === 'balance') return true;
  if (link.type !== 'installment') return false;
  const open = paymentsReceivedModel.countReservationInstallmentsByReservationIdAndPaid(database, Number(link.reservationId));
  return Number(open.n) === 0;
}

const BALANCE_NOT_PAID = { httpStatus: 409, error: 'BALANCE_NOT_PAID', message: 'Le solde n’est pas réglé.' };

/**
 * Loop r1 R16 — the « Solde reçu » receipt sent by hand: refused (409, preview and send) unless the balance is closed — the solde is
 * collected (books or caisse interne), or the stay has a plan with no unpaid installment. The automatic path is the payment's own event and
 * never reads this.
 */
function balanceReceivedRefusal(database, reservationId) {
  const row = paymentsReceivedModel.findReservationsById(database, Number(reservationId));
  if (!row) return null;
  if (Number(row.balancePaid || 0) === 1 || Number(row.balancePaidCash || 0) === 1) return null;
  if (Number(row.installmentsTarget || 0) > 0) {
    const open = paymentsReceivedModel.countReservationInstallmentsByReservationIdAndPaid(database, Number(reservationId));
    if (Number(open.n) === 0) return null;
  }
  return BALANCE_NOT_PAID;
}

module.exports = { ANNOUNCED_TYPES, stayOfLink, noticeOf, listReceived, closesTheBalance, balanceReceivedRefusal };
