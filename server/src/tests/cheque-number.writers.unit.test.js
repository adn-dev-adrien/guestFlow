// specs/reservations/reservation-fiche-declutter.md rules 14, 16, 17 — the number follows the planned date on a sale outside a stay, on an installment,
// in the ledger's correction form and in « Chèques à déposer ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  db, settlements, connect, chequeStay,
} = require('./chequePlannedBankDateFixture');
const standaloneSale = require('../domains/payments/utils/standaloneSale');
const sales = require('../domains/payments/models/standaloneSalesModel');
const payments = require('../domains/payments/models/standalonePaymentsModel');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const today = todayIso();
const planned = addDaysToIsoDate(today, 10);
const option = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance', 50, 'per_stay', 1, 'catering')").run().lastInsertRowid);
sales.setExternalRate('catering', 20);

const newSale = () => standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customer: { email: 'client@exemple.fr' } }).document.document;

test('rule 14 — a sale outside a stay keeps the number; a bad one is refused on its field', () => {
  connect();
  const sale = newSale();
  const refused = standaloneSale.takePayment(sale.id, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned, chequeNumber: '12ab' }], paidAt: today });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.field, 'chequeNumber');
  const taken = standaloneSale.takePayment(sale.id, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned, chequeNumber: '0042' }], paidAt: today });
  assert.equal(payments.paymentsOf(sale.id)[0].tenders[0].chequeNumber, '0042');
  assert.deepEqual(pendingCheques.pending(db).map((c) => c.chequeNumber), ['0042']);
  assert.ok(taken.paymentId);
});

test('rule 16 — correcting the payment of a sale without mentioning the number keeps it, null clears it', () => {
  connect();
  const sale = newSale();
  standaloneSale.takePayment(sale.id, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned, chequeNumber: '777' }], paidAt: today });
  const amend = (chequeNumber) => {
    const payment = payments.paymentsOf(sale.id)[0];
    const current = sales.findSale(sale.id);
    return standaloneSale.amendPayment(sale.id, payment.id, {
      tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned, ...(chequeNumber === undefined ? {} : { chequeNumber }) }], version: current.version,
    });
  };
  const stored = () => payments.paymentsOf(sale.id)[0].tenders[0].chequeNumber || null;
  assert.equal(amend(undefined).status, 200);
  assert.equal(stored(), '777');
  assert.equal(amend(null).status, 200);
  assert.equal(stored(), null);
});

test('rule 17 — « Chèques à déposer » and the fiche read the number of a stay cheque', () => {
  connect();
  const stay = chequeStay({ paidDate: addDaysToIsoDate(today, -3), planned: today });
  const line = settlements.listFor(stay.id)[0].tenders[0];
  db.prepare('UPDATE payment_tenders SET chequeNumber = ? WHERE settlementId = ? AND method = ?').run('1234567', stay.settlementId, line.method);
  assert.deepEqual(pendingCheques.pending(db).filter((c) => c.reservationId === stay.id).map((c) => c.chequeNumber), ['1234567']);
  assert.equal(settlements.listFor(stay.id)[0].tenders[0].chequeNumber, '1234567');
});
