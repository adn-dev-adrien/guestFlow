// specs/payments/cancellation-insurance.md rule 36 and specs/accounting/stay-invoices.md rule 20 (loop dec3 insurance-8) — the invoice of a stay that holds a processor-priced insurance line cuts it in two lines:
// the premium exempt, the margin at its own rate. The payment's total does not move. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');

const { setup, payDeposit, total } = require('./stayInvoicesFixture');

function insured(db, { split = true } = {}) {
  db.prepare("INSERT INTO options (id, title, price, priceType, isCancellationInsurance) VALUES (5, 'Assurance annulation', 0, 'per_stay', 1)").run();
  db.prepare("INSERT INTO options (id, title, price, priceType) VALUES (6, 'Ménage', 80, 'per_stay')").run();
  const line = (optionId, totalPrice, extra = {}) => db.prepare(`INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, ${Object.keys(extra).join(', ') || 'inComplement'})
    VALUES (10, ?, 1, ?, 1, 'per_stay', ?, 0, ${Object.keys(extra).map(() => '?').join(', ') || '0'})`).run(optionId, totalPrice, totalPrice, ...Object.values(extra));
  line(5, 65, split ? { insurancePremiumCents: 5000, insuranceMarginVatRate: 20 } : {});
  line(6, 80);
}

test('rule 36 — the options of a payment holding an insurance line are cut: premium exempt, margin at 20 %', async () => {
  const t = setup();
  insured(t.db);
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  const [request] = t.issued;
  const premium = request.items.find((item) => item.title === 'Assurance annulation · prime');
  const margin = request.items.find((item) => item.title === 'Assurance annulation · frais de gestion');
  assert.ok(premium && margin, 'two insurance lines');
  assert.equal(premium.vatRate, 0);
  assert.equal(margin.vatRate, 20);
  assert.equal(total(request), request.expectedTotalCents);
  assert.equal(premium.amountCents + margin.amountCents, Math.round(premium.amountCents / 50 * 65));
});

test('rule 36 — a stay without a split keeps one options line', async () => {
  const t = setup();
  insured(t.db, { split: false });
  payDeposit(t.db);
  await t.invoicing.syncStay(10);
  assert.equal(t.issued[0].items.some((item) => item.title.startsWith('Assurance annulation')), false);
});
