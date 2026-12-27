// specs/clients/client-purchases-and-merge.md rules 2-3, 6, 17 — how the lines of the « Achats » list hang together: a voucher the client spent on his own session is a sub-line of it (no euro counted twice),
// a line naming a parent that is not in the list is dropped, a bath added on the stay's page is a sub-line of its stay, and a provider that needs the other lines reads their keys from the core.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, client, property, reservation, insertRow } = require('./testDb');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../shared/dateDays');
const { shape } = require('../domains/clients/utils/clientPurchasesShape');
const purchasesModel = require('../domains/clients/models/clientPurchasesModel');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const bath = optionalPlugin(() => require('../plugins/hourly-resources/clientLinks'));
const shop = optionalPlugin(() => require('../plugins/guest-app/clientPurchases'));
const vouchers = optionalPlugin(() => require('../plugins/gift-vouchers/clientPurchases'));

require('../db/bootstrap').wirePorts();

const TODAY = todayIso();
const ago = (days) => addDaysToIsoDate(TODAY, -days);
test.afterEach(() => registry.reset());

const line = (over = {}) => ({
  key: 'x:1', kind: 'bath', kindLabel: 'Séance', title: 'Bain nordique', date: ago(3), dateLabel: 'd', amountCents: 5000, status: null, href: '/passages/1', parentRef: null, parentIncludes: false, ...over,
});

test('rule 6 — a voucher spent on the client\'s own session is a sub-line « Bon cadeau utilisé », outside the total; an unused voucher and one spent by someone else stay counted lines', { skip: skipWithout(['hourly-resources', 'gift-vouchers']) }, () => {
  const db = testDb({ plugins: ['hourly-resources', 'gift-vouchers'] });
  const clientId = client(db);
  const resourceId = insertRow(db, 'resources', { name: 'Bain nordique', priceType: 'per_hour', price: 50 });
  const mine = insertRow(db, 'resource_bookings', { resourceId, clientId, date: ago(5), startTime: '18:00', endTime: '19:00', totalPrice: 90 });
  const theirs = insertRow(db, 'resource_bookings', { resourceId, clientId: client(db), date: ago(5), startTime: '20:00', endTime: '21:00', totalPrice: 90 });
  let n = 0;
  const voucher = (usedOn) => {
    const orderId = insertRow(db, 'gift_voucher_orders', { amountCents: 9000, email: 'a@exemple.fr', source: 'site', state: 'issued', createdAt: `${ago(30)}T09:00:00.000Z` });
    n += 1;
    const id = insertRow(db, 'gift_vouchers', { orderId, number: `BC-${n}`, codeHash: `h${n}`, codeEncrypted: 'c', amountCents: 9000, issuedAt: ago(30), expiresOn: ago(-300) });
    if (usedOn) {
      insertRow(db, 'gift_voucher_uses', {
        voucherId: id, state: 'booked', resourceId, date: ago(5), startTime: '18:00', endTime: '19:00', email: 'a@exemple.fr', holdRef: `r${n}`, heldUntil: ago(5), createdAt: ago(6), bookingId: usedOn,
      });
    }
    return id;
  };
  const spent = voucher(mine);
  const unused = voucher(null);
  const spentByOther = voucher(theirs);
  const bathLines = bath.createClientLinks(db).purchases({ clientId });
  const voucherLines = vouchers.createClientPurchases(db)({ emails: ['a@exemple.fr'], keys: bathLines.map((entry) => entry.key) });
  const out = shape({ today: TODAY, plugin: [...bathLines, ...voucherLines] });
  const top = out.entries.map((entry) => entry.key).sort();
  assert.deepEqual(top, [`gift-voucher:${spentByOther}`, `gift-voucher:${unused}`, `resource-booking:${mine}`].sort());
  const bathEntry = out.entries.find((entry) => entry.key === `resource-booking:${mine}`);
  assert.deepEqual(bathEntry.children.map((child) => [child.key, child.countedInTotal, child.includedLabel, child.amountCents]), [[`gift-voucher:${spent}`, false, 'Bon cadeau utilisé', 9000]]);
  assert.equal(out.totalCents, 9000 + 9000 + 9000, 'the session at its full price, the two vouchers that paid nothing here');
});

test('rule 3 — a line naming a parent that is not in the list is dropped, never promoted to a counted line of its own', () => {
  const out = shape({
    today: TODAY,
    stays: [{ id: 1, startDate: ago(10), endDate: ago(8), kind: 'reservation', finalPrice: 400, propertyName: 'A' }],
    plugin: [line({ key: 'resource-booking:9', parentRef: 'reservation:99', parentIncludes: true }), line({ key: 'guest-order:1', parentRef: 'resource-booking:9', parentIncludes: true }), line({ key: 'x:2', parentRef: 'reservation:1', parentIncludes: true })],
  });
  assert.deepEqual(out.entries.map((entry) => [entry.key, entry.children.map((child) => child.key)]), [['reservation:1', ['x:2']]]);
  assert.equal(out.totalCents, 40000);
});

test('rule 3 — a line bought inside a session that is itself in a stay hangs from the stay', () => {
  const out = shape({
    today: TODAY,
    stays: [{ id: 1, startDate: ago(10), endDate: ago(8), kind: 'reservation', finalPrice: 400, propertyName: 'A' }],
    plugin: [line({ key: 'resource-booking:9', parentRef: 'reservation:1', parentIncludes: true }), line({ key: 'guest-order:1', kind: 'order', parentRef: 'resource-booking:9', parentIncludes: true })],
  });
  assert.deepEqual(out.entries[0].children.map((child) => child.key), ['resource-booking:9', 'guest-order:1']);
});

test('rule 3 — the bath provider ignores the sessions of a devis', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = testDb({ plugins: ['hourly-resources'] });
  const clientId = client(db);
  const resourceId = insertRow(db, 'resources', { name: 'Bain', priceType: 'per_hour', price: 50 });
  const quote = reservation(db, { clientId, kind: 'devis', startDate: ago(2) });
  const stay = reservation(db, { clientId, startDate: ago(20) });
  insertRow(db, 'resource_bookings', { resourceId, reservationId: quote, date: ago(1), startTime: '18:00', endTime: '19:00', totalPrice: 50 });
  const onStay = insertRow(db, 'resource_bookings', { resourceId, reservationId: stay, date: ago(19), startTime: '18:00', endTime: '19:00', totalPrice: 50 });
  assert.deepEqual(bath.createClientLinks(db).purchases({ clientId }).map((entry) => entry.key), [`resource-booking:${onStay}`]);
});

test('rule 3 — a bath added on the stay\'s page (a `reservation_resources` line with sessions) is a sub-line of its stay with the resource\'s name and the sessions\' date and time, in the stay\'s price', () => {
  const db = testDb();
  const clientId = client(db);
  const propertyId = property(db, { name: 'Granja' });
  const stay = reservation(db, { clientId, propertyId, startDate: ago(10), finalPrice: 500 });
  const quote = reservation(db, { clientId, propertyId, kind: 'devis', startDate: ago(3) });
  const resourceId = insertRow(db, 'resources', { name: 'Bain nordique', priceType: 'per_hour', price: 50 });
  const sessions = JSON.stringify([{ date: ago(9), startTime: '18:30', endTime: '19:30' }]);
  insertRow(db, 'reservation_resources', { reservationId: stay, resourceId, quantity: 1, totalPrice: 50, sessions });
  insertRow(db, 'reservation_resources', { reservationId: stay, resourceId, quantity: 1, totalPrice: 20, sessions: null });
  insertRow(db, 'reservation_resources', { reservationId: quote, resourceId, quantity: 1, totalPrice: 50, sessions });
  const out = purchasesModel.create(db).purchasesOf(clientId);
  assert.equal(out.entries.length, 1);
  const [child, ...rest] = out.entries[0].children;
  assert.equal(rest.length, 0);
  assert.deepEqual([child.kindLabel, child.title, child.amountCents, child.countedInTotal, child.includedLabel, child.href], ['Séance', 'Bain nordique', 5000, false, 'dans le prix du séjour', `/reservations/${stay}`]);
  assert.ok(child.dateLabel.endsWith('· 18 h 30'));
  assert.equal(out.totalCents, 50000);
});

test('rule 17 — the shop provider takes its parents from the keys the core passes: no read of the bath plugin\'s table, so it runs where that plugin is absent', { skip: skipWithout(['guest-app']) }, () => {
  const db = testDb({ plugins: ['guest-app'] });
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'resource_bookings'").get(), undefined);
  const stay = reservation(db, { clientId: client(db) });
  insertRow(db, 'guest_orders', { reservationId: stay, payment: 'note', status: 'confirmed', linesJson: '[]', total: 10, createdAt: `${ago(2)}T10:00:00.000Z` });
  const provider = shop.createClientPurchases(db);
  assert.equal(provider({ keys: [`reservation:${stay}`] }).length, 1);
  assert.deepEqual(provider({ keys: [] }), []);
});

test('rule 17 — a provider declared `afterOthers` receives the keys of the stays and of the lines the other providers returned', () => {
  const db = testDb();
  const clientId = client(db);
  const stay = reservation(db, { clientId, startDate: ago(5), finalPrice: 100 });
  registry.configure({ isActive: () => true, allows: () => true });
  let seen;
  createContext('late-plugin', { db: {} }).clientPurchases((args) => { seen = args.keys; return []; }, { afterOthers: true });
  createContext('early-plugin', { db: {} }).clientPurchases(() => [line({ key: 'resource-booking:5' })]);
  purchasesModel.create(db).purchasesOf(clientId);
  assert.deepEqual(seen, [`reservation:${stay}`, 'resource-booking:5']);
});
