/**
 * The cheques with a planned bank date, and which of them are still to be cashed (specs/payments/cheque-planned-bank-date.md rules 21, 24, 25) —
 * the one source of the Comptabilité list, the Suivi financier and the home reminder. A cheque recorded before the planned date existed is not
 * among them (rule 23).
 *
 *   list(db)    → every dated cheque, soonest planned first: `{ ledgerKey, reservationId (0 outside a stay), saleId, paymentId, amountCents,
 *                 plannedBankDate, chequeNumber, receivedDate, creditDay (the day the journal books it, null while not cashed), label, opens }`
 *   pending(db) → those not cashed yet
 *
 * « Cashed » is the journal's own answer (`bankCreditDays.chequeBookingDays`): its credits cover it, or — without a bank reconciliation — its
 * planned day has come, or a downloaded file already holds it.
 */

const bankCreditDays = require('./bankCreditDays');
const standalonePayments = require('../../payments/models/standalonePaymentsModel');
const standaloneSales = require('../../payments/models/standaloneSalesModel');

const nameOf = (client) => `${(client && client.firstName) || ''} ${(client && client.lastName) || ''}`.trim();

function stayCheques(db) {
  return db.prepare(`SELECT s.id AS settlementId, s.parts, s.reservationId, s.paidDate, t.amountCents, t.plannedBankDate, t.chequeNumber, c.firstName, c.lastName
      FROM read_payment_settlements s
      JOIN read_payment_tenders t ON t.settlementId = s.id
      JOIN read_reservations r ON r.id = s.reservationId
      LEFT JOIN read_clients c ON c.id = r.clientId
     WHERE t.method = 'cheque' AND t.plannedBankDate IS NOT NULL`).all().map((row) => ({
    ledgerKey: `settlement-${row.settlementId}-cheque`,
    reservationId: row.reservationId,
    saleId: null,
    paymentId: null,
    installment: /"kind":"installment"/.test(row.parts),
    amountCents: row.amountCents,
    plannedBankDate: row.plannedBankDate,
    chequeNumber: row.chequeNumber || null,
    receivedDate: row.paidDate,
    label: nameOf(row),
    opens: `/reservations/${row.reservationId}`,
  }));
}

function saleCheques() {
  return standalonePayments.datedChequePayments().map((row) => {
    const sale = standaloneSales.findSale(row.saleId) || {};
    const client = sale.clientId ? standaloneSales.clientById(sale.clientId) : null;
    // A session sold through a plugin opens on its passage; another sale has no page of its own.
    const booking = /^resource-booking:(\d+)$/.exec(String(sale.originRef || ''));
    return {
      ledgerKey: `sale:standalone:${row.saleId}:cheque-${row.paymentId}`,
      reservationId: 0,
      saleId: row.saleId,
      paymentId: row.paymentId,
      amountCents: row.amountCents,
      plannedBankDate: row.plannedBankDate,
      chequeNumber: row.chequeNumber || null,
      receivedDate: row.paidAt,
      label: (client && !client.isPassage ? nameOf(client) : sale.customerName) || 'Vente hors séjour',
      opens: booking ? `/passages/${booking[1]}` : null,
    };
  });
}

function dated(db, cheques) {
  const days = bankCreditDays.chequeBookingDays(db, cheques);
  return cheques.map((cheque) => ({ ...cheque, creditDay: days.get(cheque.ledgerKey) }));
}

function list(db) {
  return dated(db, [...stayCheques(db), ...saleCheques()])
    .sort((a, b) => a.plannedBankDate.localeCompare(b.plannedBankDate) || a.ledgerKey.localeCompare(b.ledgerKey));
}

const pending = (db) => list(db).filter((cheque) => !cheque.creditDay);

/** The dated cheques of the stays, cashed or not, by reservation id (rule 24) — empty on a schema without the settlement tables. */
function byStay(db) {
  const out = new Map();
  let cheques;
  try { cheques = stayCheques(db); } catch { return out; }
  if (!cheques.length) return out;
  for (const cheque of dated(db, cheques)) {
    out.set(cheque.reservationId, [...(out.get(cheque.reservationId) || []), cheque]);
  }
  return out;
}

/** The cheques of one stay still to be cashed. */
const pendingOfStay = (db, reservationId) => (byStay(db).get(Number(reservationId)) || []).filter((cheque) => !cheque.creditDay);

/** These settlements with `bankedOn` on their dated cheque lines: the Paris day of the credit, null until reconciled (rule 9). */
function withBankDays(db, settlements) {
  const creditDay = bankCreditDays.chequeDayOf(db, { reconciledOnly: true });
  return settlements.map((s) => ({
    ...s,
    tenders: (s.tenders || []).map((t) => (t.method === 'cheque' && t.plannedBankDate ? {
      ...t, bankedOn: creditDay({ reservationId: s.reservationId, ledgerKey: `settlement-${s.id}-cheque`, amountCents: t.amountCents, plannedBankDate: t.plannedBankDate }),
    } : t)),
  }));
}

/** A sale's payments with `bankedOn` on their dated cheque lines, as `withBankDays` does for a stay (rule 26). */
function withSaleBankDays(db, saleId, payments) {
  const creditDay = bankCreditDays.chequeDayOf(db, { reconciledOnly: true });
  return payments.map((p) => ({
    ...p,
    tenders: (p.tenders || []).map((t) => (t.method === 'cheque' && t.plannedBankDate ? {
      ...t, bankedOn: creditDay({ reservationId: 0, ledgerKey: `sale:standalone:${saleId}:cheque-${p.id}`, amountCents: t.amountCents, plannedBankDate: t.plannedBankDate }),
    } : t)),
  }));
}

/** What of these cheques is still to be cashed, in euros. */
const pendingAmountOf = (cheques) => (cheques || []).filter((c) => !c.creditDay).reduce((sum, c) => sum + Number(c.amountCents), 0) / 100;

module.exports = { list, pending, byStay, pendingOfStay, pendingAmountOf, withBankDays, withSaleBankDays };
