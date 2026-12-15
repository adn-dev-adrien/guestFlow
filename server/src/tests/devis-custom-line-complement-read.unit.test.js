// specs/devis/devis-extras-parity-and-price-lock.md rule 22 — a devis reads its custom lines with their « Compl. » flag:
// a line forced to the arrival complement survives findById, update, extend and the PDF replay.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const devisModel = require('../domains/devis/models/devisModel');
const { generateDevisPdf } = require('../domains/devis/utils/devisPdf');
const { labels } = require('../domains/devis/utils/devisPdfLabels');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const START = addDaysToIsoDate(todayIso(), 90);
const END = addDaysToIsoDate(START, 2);
const SETTINGS = { companyName: 'Domaine', vatRate: 10, quoteValidityDays: 30 };
const PCT = 9401;
const FIXED = 9402;
db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPercentage, touristTaxFixedAmount, depositEnabled, depositPercent, defaultCautionAmount, balanceDaysBefore)
  VALUES (?, 'Pct', 8, 'percentage_accommodation', 5, 0, 1, 30, 0, 7)`).run(PCT);
db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPerDayPerPerson, depositEnabled, depositPercent, defaultCautionAmount, balanceDaysBefore)
  VALUES (?, 'Fixe', 8, 'per_day_per_person', 1.2, 1, 30, 0, 7)`).run(FIXED);
for (const id of [PCT, FIXED]) db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 300)").run(id);
const clientId = Number(db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Jo', 'Ng')").run().lastInsertRowid);
const model = devisModel.buildModel(db);

const body = (propertyId, extra = {}) => ({
  propertyId, clientId, startDate: START, endDate: END, adults: 2, platform: 'direct',
  customOptions: [
    { customKey: 'Ménage fin', description: 'Ménage fin', amount: 50, offered: false, inComplement: 1 },
    { customKey: 'Panier', description: 'Panier', amount: 100, offered: false, inComplement: 0 },
  ],
  forceMinNights: true, forceChangeover: true, forceMaxNights: true, ...extra,
});
const COLS = 'finalPrice, touristTaxTotal, depositAmount, balanceAmount, complementAmount, stayDiscountAmount';
const row = (id) => db.prepare(`SELECT ${COLS} FROM reservations WHERE id = ?`).get(id);
const flags = (id) => db.prepare('SELECT description, inComplement FROM reservation_custom_options WHERE reservationId = ? ORDER BY id').all(id);
// What the fiche sends back on a save: the lines as GET /api/devis/:id hands them over.
const sentBack = (loaded) => loaded.options.filter((o) => o.isCustom).map((o) => ({
  customKey: o.title, description: o.description, amount: Number(o.originalTotalPrice ?? o.unitPrice),
  offered: Boolean(o.offered), inComplement: Number(o.inComplement || 0) === 1,
}));

const CASES = [
  ['fixed tax, no discount', FIXED, {}],
  ['percentage tax, amount discount', PCT, { stayDiscountMode: 'amount', stayDiscountValue: 300 }],
  ['percentage tax, 20 % discount', PCT, { stayDiscountMode: 'percent', stayDiscountValue: 20 }],
];

for (const [label, propertyId, discount] of CASES) {
  test(`rule 22 — ${label}: findById, update and extend keep the forced line`, () => {
    const created = model.create(body(propertyId, discount));
    assert.equal(created.ok, true);
    const id = created.data.id;
    const before = row(id);
    assert.equal(before.complementAmount, 50);

    const loaded = model.findById(id);
    assert.deepEqual(loaded.options.filter((o) => o.isCustom).map((o) => [o.title, Number(o.inComplement)]), [['Ménage fin', 1], ['Panier', 0]]);

    const saved = model.update(id, body(propertyId, { ...discount, customOptions: sentBack(loaded) }));
    assert.equal(saved.ok, true);
    assert.deepEqual(row(id), before, 'an untouched re-save moves nothing');
    assert.deepEqual(flags(id), [{ description: 'Ménage fin', inComplement: 1 }, { description: 'Panier', inComplement: 0 }]);

    db.prepare("UPDATE reservations SET validUntil = ?, devisStatus = 'sent' WHERE id = ?").run(addDaysToIsoDate(todayIso(), -1), id);
    const extended = model.extend(id);
    assert.equal(extended.ok, true);
    const after = row(id);
    assert.equal(after.complementAmount, 50, 'the arrival complement survives « Prolonger »');
    assert.equal(after.finalPrice, before.finalPrice);
    assert.equal(after.touristTaxTotal, before.touristTaxTotal);
    assert.deepEqual(flags(id), [{ description: 'Ménage fin', inComplement: 1 }, { description: 'Panier', inComplement: 0 }]);
  });
}

test('rule 22 — percentage tax + amount discount: the PDF TOTAL TTC is the stored final price + stored tax', async () => {
  const created = model.create(body(PCT, { stayDiscountMode: 'amount', stayDiscountValue: 300 }));
  const id = created.data.id;
  const stored = row(id);
  const totals = [];
  const stay = model.findById(id);
  await generateDevisPdf({ ...stay, __traceTotals: (t) => totals.push(...t) }, SETTINGS, model.recomputeQuote(id));
  const byLabel = Object.fromEntries(totals.map((l) => [l.label, l.amount]));
  const L = labels('fr');
  assert.equal(byLabel[L.grandTotal], Math.round((stored.finalPrice + stored.touristTaxTotal) * 100) / 100);
  assert.equal(Object.entries(byLabel).find(([k]) => /taxe de séjour/i.test(k))?.[1], stored.touristTaxTotal);
});
