// specs/accounting/reconciliation-row-opens-fiche.md rules 5-9 — the server names what each reconciliation row opens and the number it
// shows: a stay, a passage (core sale from a resource booking, or a website session paid by link), a gift voucher, anything else. Fictional data.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const registry = require('../../sdk/registry');
const { db: appDb, dayAt, build, reset } = require('./mollieFixture');
const standaloneSale = require('../../../domains/payments/utils/standaloneSale');
const payments = require('../../../domains/payments/models/standalonePaymentsModel');
const salesModel = require('../../../domains/payments/models/standaloneSalesModel');
const { createRowTarget, shortDate } = require('../reconciliation/rowTarget');

function tables() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE standalone_sales (id INTEGER PRIMARY KEY, originRef TEXT);
    CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, date TEXT NOT NULL);
    CREATE TABLE resource_session_orders (id INTEGER PRIMARY KEY, ref TEXT UNIQUE, bookingId INTEGER, date TEXT);
    -- date-literal-ok: formatting only (dd/mm), never compared with today
    INSERT INTO resource_bookings (id, date) VALUES (7, '2026-12-23'), (9, '2026-11-30');
    INSERT INTO standalone_sales (id, originRef) VALUES (1, 'resource-booking:7'), (2, NULL);
    -- date-literal-ok: formatting only (dd/mm), never compared with today
    INSERT INTO resource_session_orders (ref, bookingId, date) VALUES ('tok-abc', 9, '2026-11-30');`);
  return createRowTarget(db);
}

test('rule 6 — a stay opens /reservations/<id> and shows its reservation number, or null when it has none', () => {
  const target = tables();
  assert.deepEqual(target.ofBrief({ id: 42, reservationNumber: '202610005' }), { opens: '/reservations/42', number: '202610005' });
  assert.deepEqual(target.ofBrief({ id: 42, reservationNumber: '' }), { opens: '/reservations/42', number: null });
});

test('rule 7 — a core sale from resource-booking:7 opens /passages/7 and shows the session date dd/mm', () => {
  assert.deepEqual(tables().ofBrief({ id: null, saleKey: 'standalone:1:2026-11-30', saleDate: '2026-11-30' }), { opens: '/passages/7', number: '23/12' }); // date-literal-ok: formatting only (dd/mm), never compared with today
});

test('rule 7 — a website session paid by link (outsideSession:<ref>) opens the booking of its order', () => {
  assert.deepEqual(tables().ofBrief({ id: null, saleKey: 'outsideSession:tok-abc:2026-11-30', saleDate: '2026-11-30' }), { opens: '/passages/9', number: '30/11' }); // date-literal-ok: formatting only (dd/mm), never compared with today
});

test('rule 8 — a gift voucher sale opens /bons-cadeaux?bon=<id> and shows the sale date', () => {
  const target = tables();
  assert.deepEqual(target.ofBrief({ id: null, saleKey: 'giftVoucher:5', saleDate: '2026-12-02' }), { opens: '/bons-cadeaux?bon=5', number: '02/12' }); // date-literal-ok: formatting only (dd/mm), never compared with today
  assert.deepEqual(target.ofBrief({ id: null, saleKey: 'giftVoucher:5:2026-12-02' }), { opens: '/bons-cadeaux?bon=5', number: '02/12' });
});

test('rule 9 — a sale no rule resolves opens nothing and shows its date, or null', () => {
  const target = tables();
  assert.deepEqual(target.ofBrief({ id: null, saleKey: 'standalone:2:2026-12-05', saleDate: '2026-12-05' }), { opens: null, number: '05/12' }); // date-literal-ok: formatting only (dd/mm), never compared with today
  assert.deepEqual(target.ofBrief({ id: null, saleKey: 'outsideSession:unknown' }), { opens: null, number: null });
  assert.equal(shortDate('not a day'), null);
});

test('rule 5 — the controller carries opens and number on every item: a passage sale opens its booking', () => {
  reset();
  appDb.prepare("DELETE FROM payment_allocations WHERE documentRef LIKE 'standalone:%'").run();
  ['standalone_sale_obligations', 'standalone_sale_history', 'standalone_sale_payments', 'standalone_sale_lines', 'standalone_sales'].forEach((t) => appDb.prepare(`DELETE FROM ${t}`).run());
  registry.reset(); registry.configure({ isActive: () => true, allows: () => true });
  salesModel.setExternalRate('drinks', 20);
  const option = Number(appDb.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Séance test', 50, 'per_stay', 1, 'drinks')").run().lastInsertRowid);
  const saleId = standaloneSale.sell({ lines: [{ articleRef: `option:${option}`, quantity: 1 }], customerName: 'Exemple', originRef: 'resource-booking:7' }).document.document.id;
  const paid = dayAt(-6);
  payments.record({ saleId, paidAt: paid, tenders: [{ method: 'card', amountCents: 5000 }], receivedCents: 5000, allocations: [] });
  const { controller } = build({ startDate: dayAt(-60), settings: { mollieCardOnSiteSince: dayAt(-30) } });
  const items = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items);
  items.forEach((i) => assert.ok('opens' in i.reservation && 'number' in i.reservation));
  const mine = items.filter((i) => i.reservation.saleKey === `standalone:${saleId}:${paid}`);
  assert.ok(mine.length > 0, 'the on-site card sale is expected');
  mine.forEach((i) => assert.equal(i.reservation.opens, '/passages/7'));
  appDb.prepare('DELETE FROM standalone_sales').run();
  registry.reset();
});
