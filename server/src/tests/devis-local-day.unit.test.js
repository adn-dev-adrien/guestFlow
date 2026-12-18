// specs/devis/devis-pdf-and-tourist-tax-fixes.md rule 23 and specs/devis/devis-extras-parity-and-price-lock.md
// rule 21 — a devis reads « today » and its creation day in the operator's time zone, like the rest
// of the server. The clock is frozen at 2026-10-30T23:30Z: 31/10 00:30 in Paris, still 30/10 in UTC.
process.env.TZ = 'Europe/Paris';

const FROZEN = Date.parse('2026-10-30T23:30:00Z');
const RealDate = Date;
global.Date = class extends RealDate {
  constructor(...args) { if (args.length === 0) super(FROZEN); else super(...args); }
  static now() { return FROZEN; }
};

const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, settings, property, client } = require('./testDb');

const devisModel = require('../domains/devis/models/devisModel');
const { __test: { resolveDevisDates } } = require('../domains/devis/utils/devisPdf');
const { todayIso } = require('../shared/localDate');

function freshModel() {
  const db = testDb();
  settings(db, { quoteValidityDays: 30 });
  property(db, { id: 1, name: 'Maison test' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  let seq = 0;
  db.generateDevisNumber = () => `D-TEST-${++seq}`;
  return { model: devisModel.buildModel(db), db };
}

const STAY = { propertyId: 1, clientId: 1, startDate: '2027-07-10', endDate: '2027-07-13', adults: 2, platform: 'direct' };

function sentDevisValidUntil(db, model, validUntil) {
  const created = model.create(STAY);
  assert.ok(created.data && created.data.id, JSON.stringify(created));
  db.prepare("UPDATE reservations SET validUntil = ?, devisStatus = 'sent' WHERE id = ?").run(validUntil, created.data.id);
  return created.data.id;
}

test('the frozen clock sits in the window where Paris is one day ahead of UTC', () => {
  assert.equal(todayIso(), '2026-10-31');
  assert.equal(new Date().toISOString().slice(0, 10), '2026-10-30');
});

test('rule 23 — a devis created at 00:30 Paris counts its validity from the Paris day', () => {
  const { model, db } = freshModel();
  const { data } = model.create(STAY);
  const row = db.prepare('SELECT createdAt, validUntil FROM reservations WHERE id = ?').get(data.id);
  assert.equal(row.createdAt, '2026-10-30 23:30:00', 'the stored timestamp stays UTC');
  assert.equal(row.validUntil, '2026-11-30');
});

test('rule 23 — a legacy devis without validUntil resolves it from its local creation day', () => {
  const { model, db } = freshModel();
  const { data } = model.create(STAY);
  db.prepare("UPDATE reservations SET validUntil = NULL, createdAt = '2026-10-01 22:30:00' WHERE id = ?").run(data.id);
  // 22:30Z on 01/10 is 02/10 00:30 in Paris (CEST).
  assert.equal(model.findById(data.id).validUntil, '2026-11-01');
});

test('rule 23 — a devis drawn from a reservation at 00:30 Paris counts its validity from the Paris day', () => {
  const { model, db } = freshModel();
  const { lastInsertRowid } = db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform, finalPrice)
    VALUES ('reservation', 1, 1, '2027-07-10', '2027-07-13', 2, 'direct', 360)`).run();
  const converted = model.convertFromReservation(lastInsertRowid);
  assert.ok(!converted.error, JSON.stringify(converted));
  const row = db.prepare("SELECT validUntil FROM reservations WHERE kind = 'devis'").get();
  assert.equal(row.validUntil, '2026-11-30');
});

test('rule 21 — a devis valid until yesterday (Paris) reads expired and extendable', () => {
  const { model, db } = freshModel();
  const id = sentDevisValidUntil(db, model, '2026-10-30');
  const found = model.findById(id);
  assert.equal(found.expired, true);
  assert.equal(found.extendable, true);
});

test('rule 21 — the list chip reads the Paris day', () => {
  const { model, db } = freshModel();
  sentDevisValidUntil(db, model, '2026-10-30');
  const [row] = model.list({});
  assert.equal(row.expired, true);
});

test('rule 21 — « prolonger » accepts a devis that expired yesterday (Paris) and opens the window today', () => {
  const { model, db } = freshModel();
  const id = sentDevisValidUntil(db, model, '2026-10-30');
  const preview = model.previewExtension(id);
  assert.ok(!preview.error, JSON.stringify(preview));
  const extended = model.extend(id);
  assert.ok(!extended.error, JSON.stringify(extended));
  assert.equal(db.prepare('SELECT validUntil FROM reservations WHERE id = ?').get(id).validUntil, '2026-11-30');
});

test('rule 21 — saving a devis that expired yesterday (Paris) re-issues its window from today', () => {
  const { model, db } = freshModel();
  const id = sentDevisValidUntil(db, model, '2026-10-30');
  const saved = model.update(id, { ...STAY, status: 'sent' });
  assert.ok(!saved.error, JSON.stringify(saved));
  assert.equal(db.prepare('SELECT validUntil FROM reservations WHERE id = ?').get(id).validUntil, '2026-11-30');
});

test('rule 23 — the PDF « Date du devis » is the Paris day of a UTC createdAt', () => {
  const dates = resolveDevisDates({ createdAt: '2026-10-30 23:30:00', validUntil: null, startDate: '2027-07-10' }, { quoteValidityDays: 30 });
  assert.deepEqual(dates, { createdAtIsoDate: '2026-10-31', validUntilIso: '2026-11-30' });
});

test('rule 23 — the PDF falls back to the Paris day when createdAt is blank', () => {
  const dates = resolveDevisDates({ createdAt: '', validUntil: '2026-12-01', startDate: '2027-07-10' }, { quoteValidityDays: 30 });
  assert.deepEqual(dates, { createdAtIsoDate: '2026-10-31', validUntilIso: '2026-12-01' });
});
