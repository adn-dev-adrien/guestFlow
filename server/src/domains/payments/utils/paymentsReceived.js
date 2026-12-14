/**
 * Reads of the online payments recorded on a stay, for the operator's notice and the home's « Paiements reçus » subject
 * (specs/payments/online-payment-notices.md rules 1, 5, 7). The sentences are written by `utils/paymentNotices.js`.
 *
 *   stayOfLink(database, link)           → the stay row (a devis link follows its devis to the stay it became), or null
 *   noticeOf(database, link)             → the operator's notice for a paid link, or null when no stay holds it
 *   listReceived(database)               → the last 24 hours' lines of the home subject, most recent first
 *   closesTheBalance(database, link)     → true for a balance link, and for the last échéance of a schedule
 */

const { paymentNotice, receivedLine } = require('./paymentNotices');

const ANNOUNCED_TYPES = ['deposit', 'balance', 'full', 'installment', 'installment-deposit'];

const STAY_SELECT = `
  SELECT r.id, r.kind, r.convertedReservationId, r.startDate, r.endDate, c.firstName, c.lastName, p.name AS propertyName
    FROM reservations r
    LEFT JOIN clients c    ON c.id = r.clientId
    LEFT JOIN properties p ON p.id = r.propertyId
   WHERE r.id = ?`;

function stayOfLink(database, link) {
  if (!link || link.saleRef || link.reservationId == null) return null;
  const own = database.prepare(STAY_SELECT).get(Number(link.reservationId));
  if (!own) return null;
  const stay = own.kind === 'devis' && own.convertedReservationId
    ? database.prepare(STAY_SELECT).get(Number(own.convertedReservationId)) : own;
  return stay && stay.kind === 'reservation' ? stay : null;
}

function noticeOf(database, link) {
  const stay = stayOfLink(database, link);
  return stay ? { stay, notice: paymentNotice({ type: link.type, amountCents: link.amountCents, stay }) } : null;
}

function listReceived(database) {
  const hasBasket = database.prepare('PRAGMA table_info(payment_links)').all().some((c) => c.name === 'basketJson');
  const noteLinks = hasBasket ? ` OR (type = 'complement' AND basketJson LIKE '%"source":"guestNote"%')` : '';
  const links = database.prepare(`
    SELECT id, reservationId, type, amountCents, paidAt FROM payment_links
     WHERE status = 'paid' AND (type IN (${ANNOUNCED_TYPES.map(() => '?').join(', ')}) ${noteLinks})
       AND paidAt IS NOT NULL AND datetime(paidAt) > datetime('now', '-24 hours')
     ORDER BY datetime(paidAt) DESC, id DESC`).all(...ANNOUNCED_TYPES);
  return links.flatMap((link) => {
    const stay = stayOfLink(database, link);
    return stay ? [receivedLine({ type: link.type, amountCents: link.amountCents, stay, paidAt: link.paidAt })] : [];
  });
}

function closesTheBalance(database, link) {
  if (link.type === 'balance') return true;
  if (link.type !== 'installment') return false;
  const open = database.prepare('SELECT COUNT(*) AS n FROM reservation_installments WHERE reservationId = ? AND paid = 0').get(Number(link.reservationId));
  return Number(open.n) === 0;
}

const BALANCE_NOT_PAID = { httpStatus: 409, error: 'BALANCE_NOT_PAID', message: 'Le solde n’est pas réglé.' };

/**
 * Loop r1 R16 — the « Solde reçu » receipt sent by hand: refused (409, preview and send) unless the balance is closed — the solde is
 * collected (books or caisse interne), or the stay has a plan with no unpaid installment. The automatic path is the payment's own event and
 * never reads this.
 */
function balanceReceivedRefusal(database, reservationId) {
  const row = database.prepare('SELECT balancePaid, balancePaidCash, installmentsTarget FROM reservations WHERE id = ?').get(Number(reservationId));
  if (!row) return null;
  if (Number(row.balancePaid || 0) === 1 || Number(row.balancePaidCash || 0) === 1) return null;
  if (Number(row.installmentsTarget || 0) > 0) {
    const open = database.prepare('SELECT COUNT(*) AS n FROM reservation_installments WHERE reservationId = ? AND paid = 0').get(Number(reservationId));
    if (Number(open.n) === 0) return null;
  }
  return BALANCE_NOT_PAID;
}

module.exports = { ANNOUNCED_TYPES, stayOfLink, noticeOf, listReceived, closesTheBalance, balanceReceivedRefusal };
