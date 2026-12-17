// specs/options/option-day-evening-prices.md rules 1-5, 9 and § 5 — the catalogue write (API shape, validation, the plain price following the Journée · Semaine cell), the per-property prices ignored
// while the switch is on (and kept), an option sold outside a stay at the moment the server names, and the boot migration.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const optionsController = require('../domains/catalogue/controllers/optionsController');
const optionsModel = require('../domains/catalogue/models/optionsModel');
const sales = require('../domains/payments/models/standaloneSalesModel');
const standaloneSale = require('../domains/payments/utils/standaloneSale');
const settingsProvider = require('../domains/reservations/ports/settingsProvider');
const catalogueProvider = require('../domains/reservations/ports/catalogueProvider');
const sinceV4300 = require('../migrations/steps/sinceV4300');
const { dropReadViews, refreshReadViews } = require('../db/readViews');

const GRID = { weekDay: 12, weekEvening: 15, weekendDay: 14, weekendEvening: 18 };
const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const detailsOf = (r) => (r.body && r.body.details ? r.body.details.map((d) => d.field) : null);
const create = (body) => { const r = res(); optionsController.create({ body: { title: 'Plateau', priceType: 'per_stay', price: 9, sellableExternally: true, vatClass: 'catering', externalVatRate: 10, ...body } }, r); return r; };
const row = (id) => db.prepare('SELECT price, momentPricing, momentPrices, momentClockResourceId FROM options WHERE id = ?').get(id);
const propertyId = Number(db.prepare("INSERT INTO properties (name) VALUES ('Granja')").run().lastInsertRowid);
sales.setExternalRate('catering', 10);

test('§ 5 — a new option is off: no moment prices, the plain price as typed; the API says so', () => {
  const { body } = create({});
  assert.deepEqual(row(body.id), { price: 9, momentPricing: 0, momentPrices: null, momentClockResourceId: null });
  const shown = optionsModel.get(body.id);
  assert.deepEqual([shown.momentPricing, shown.momentPrices, shown.momentClockResourceId], [false, null, null]);
});

test('rule 1 — the four prices are stored; the plain price becomes the Journée · Semaine one; the API returns them as numbers', () => {
  const { body } = create({ momentPricing: true, momentPrices: { ...GRID, weekDay: '12,5' } });
  assert.equal(row(body.id).price, 12.5);
  const shown = optionsModel.get(body.id);
  assert.deepEqual([shown.momentPricing, shown.momentPrices, shown.price], [true, { ...GRID, weekDay: 12.5 }, 12.5]);
  assert.equal(optionsModel.list().find((o) => o.id === body.id).momentPrices.weekendEvening, 18);
});

test('rules 1, 2 — the refusals are 422 details keyed on the switch and on each cell; nothing is written', () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM options').get().n;
  assert.deepEqual(detailsOf(create({ momentPricing: true, momentPrices: { ...GRID, weekEvening: '' } })), ['momentPrices.weekEvening']);
  assert.deepEqual(detailsOf(create({ momentPricing: true, momentPrices: GRID, priceType: 'percent_of_stay', sellableExternally: false })), ['momentPricing']);
  assert.deepEqual(detailsOf(create({ momentPricing: true, momentPrices: GRID, momentClockResourceId: 999 })), ['momentClockResourceId']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM options').get().n, before);
});

test('rule 4 — the per-property price is ignored while the switch is on, kept, and comes back when it is turned off', () => {
  const { body } = create({ propertyIds: [propertyId], propertyPrices: { [propertyId]: 99 } });
  const id = body.id;
  const unit = () => settingsProvider.create(db).for('articles', { propertyId, articleRef: { kind: 'option', id } }).price;
  assert.equal(unit(), 99);
  const on = res();
  optionsController.update({ params: { id }, body: { ...optionsModel.get(id), momentPricing: true, momentPrices: GRID, propertyPrices: { [propertyId]: 99 }, propertyIds: [propertyId] } }, on);
  assert.equal(on.statusCode, 200, JSON.stringify(on.body));
  assert.equal(unit(), 12, 'the Journée · Semaine price, not the lodging\'s');
  assert.equal(catalogueProvider.create(db).optionPriceOverride(id, propertyId), undefined);
  assert.equal(optionsModel.listForProperty(propertyId).find((o) => o.id === id).price, 12);
  assert.deepEqual(db.prepare('SELECT price FROM property_option_prices WHERE optionId = ?').all(id), [{ price: 99 }], 'the stored row stays');
  const off = res();
  optionsController.update({ params: { id }, body: { ...optionsModel.get(id), momentPricing: false, propertyPrices: { [propertyId]: 99 }, propertyIds: [propertyId] } }, off);
  assert.equal(off.statusCode, 200);
  assert.equal(row(id).momentPricing, 0);
});

test('rule 4 — the free units of the lodging\'s row stay while its price is ignored', () => {
  const { body } = create({ momentPricing: true, momentPrices: GRID });
  db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (?, ?, 77, 2)').run(propertyId, body.id);
  const seen = settingsProvider.create(db).for('articles', { propertyId, articleRef: { kind: 'option', id: body.id } });
  assert.deepEqual([seen.price, seen.freeUnits], [12, 2]);
});

test('a save that sends no switch keeps the stored grid', () => {
  const { body } = create({ momentPricing: true, momentPrices: GRID });
  const r = res();
  optionsController.update({ params: { id: body.id }, body: { title: 'Plateau', priceType: 'per_stay', price: 5 } }, r);
  assert.equal(r.statusCode, 200);
  assert.deepEqual([row(body.id).momentPricing, row(body.id).price], [1, 12]);
});

test('rules 5, 9 — an option sold outside a stay with a session is priced at the moment the server names; with none, at Journée · Semaine; a malformed moment is ignored', () => {
  const { body } = create({ momentPricing: true, momentPrices: GRID });
  const cents = (moment) => standaloneSale.quote({ lines: [{ articleRef: `option:${body.id}`, quantity: 2, ...(moment === undefined ? {} : { moment }) }] }).document.lines[0].totalCents;
  assert.equal(cents(undefined), 2400);
  assert.equal(cents({ band: 'evening', period: 'weekend' }), 3600);
  assert.equal(cents({ band: 'day', period: 'weekend' }), 2800);
  assert.equal(cents({ band: 'evening', period: 'week' }), 3000);
  assert.equal(cents({ band: 'night', period: 'weekend' }), 2400);
  assert.equal(cents('evening'), 2400);
});

test('switch off — an option sold with a moment is priced exactly as without one', () => {
  const { body } = create({ price: 9, momentPricing: false, momentPrices: GRID });
  const cents = (moment) => standaloneSale.quote({ lines: [{ articleRef: `option:${body.id}`, quantity: 1, ...(moment ? { moment } : {}) }] }).document.lines[0].totalCents;
  assert.equal(cents({ band: 'evening', period: 'weekend' }), cents(null));
  assert.equal(cents(null), 900);
});

test('§ 5 — the boot migration adds the three columns once, every existing option off', () => {
  const { body } = create({ price: 7 });
  dropReadViews(db);
  for (const column of ['momentPricing', 'momentPrices', 'momentClockResourceId']) db.exec(`ALTER TABLE options DROP COLUMN ${column}`);
  assert.ok(!db.prepare('PRAGMA table_info(options)').all().some((c) => c.name === 'momentPricing'));
  sinceV4300.run(db);
  sinceV4300.run(db);
  refreshReadViews(db);
  assert.deepEqual(db.prepare('SELECT price, momentPricing, momentPrices, momentClockResourceId FROM options WHERE id = ?').get(body.id), {
    price: 7, momentPricing: 0, momentPrices: null, momentClockResourceId: null,
  });
});
