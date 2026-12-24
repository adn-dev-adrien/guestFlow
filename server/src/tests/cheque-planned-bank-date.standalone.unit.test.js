// specs/payments/cheque-planned-bank-date.md rules 26-29 — a cheque taken on a sale outside a stay.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const { db, connect } = require('./chequePlannedBankDateFixture');
const standaloneSale = require('../domains/payments/utils/standaloneSale');
const sales = require('../domains/payments/models/standaloneSalesModel');
const pendingCheques = require('../domains/finance/models/pendingChequesModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const today = todayIso();
const option = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance', 50, 'per_stay', 1, 'catering')").run().lastInsertRowid);
sales.setExternalRate('catering', 20);

// specs/payments/cheque-planned-bank-date.md rules 26, 27
test('rules 26, 27 — the cheque carries its planned date and waits under its own key until the bank credits it', () => {
  connect();
  const planned = addDaysToIsoDate(today, 10);
  const { document } = standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customer: { email: 'client@exemple.fr' } });
  const saleId = document.document.id;
  const missing = standaloneSale.takePayment(saleId, { tenders: [{ method: 'cheque', amountCents: 5000 }], paidAt: today });
  assert.equal(missing.paymentId, undefined);
  const taken = standaloneSale.takePayment(saleId, { tenders: [{ method: 'cheque', amountCents: 5000, plannedBankDate: planned }], paidAt: today });
  const [cheque] = pendingCheques.pending(db);
  assert.equal(cheque.ledgerKey, `sale:standalone:${saleId}:cheque-${taken.paymentId}`);
  assert.equal(cheque.plannedBankDate, planned);
  assert.equal(cheque.amountCents, 5000);
});
