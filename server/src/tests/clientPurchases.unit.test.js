// specs/clients/client-purchases-and-merge.md rules 1-8, 17 — the « Achats » of the client sheet: every purchase of the client, newest first, each line with its fiche, the purchases made
// inside a stay or a session nested under it, the cancelled ones struck and outside the total, each euro counted once; a plugin contributes lines through `ctx.clientPurchases`,
// a disabled one none, a throwing one makes the list « incomplète ». The providers of the bath, the shop of the guest app and the gift vouchers run on the plugins' own tables.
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
const ahead = (days) => addDaysToIsoDate(TODAY, days);
test.afterEach(() => registry.reset());

function fake(id, provider, { live = true } = {}) {
  registry.configure({ isActive: (pluginId) => (pluginId === id ? live : true), allows: () => true });
  createContext(id, { db: {} }).clientPurchases(provider);
}
const line = (over = {}) => ({
  key: 'x:1', kind: 'bath', kindLabel: 'Séance', title: 'Bain nordique', date: ago(3), dateLabel: 'd', amountCents: 5000, status: null, href: '/passages/1', parentRef: null, parentIncludes: false, ...over,
});

test('rule 2 — a stay is a purchase, a devis and a superseded stay are not; a cancelled stay is listed', () => {
  const db = testDb();
  const clientId = client(db);
  const propertyId = property(db, { name: 'Granja' });
  reservation(db, { clientId, propertyId, startDate: ago(20), finalPrice: 400 });
  reservation(db, { clientId, propertyId, startDate: ago(10), kind: 'cancelled', finalPrice: 300 });
  reservation(db, { clientId, propertyId, startDate: ago(5), kind: 'devis', finalPrice: 999 });
  reservation(db, { clientId, propertyId, startDate: ago(4), kind: 'superseded', finalPrice: 888 });
  const { entries, totalCents, count } = purchasesModel.create(db).purchasesOf(clientId);
  assert.deepEqual(entries.map((e) => [e.kindLabel, e.title, e.amountCents, e.status]), [['Séjour', 'Granja', 30000, 'cancelled'], ['Séjour', 'Granja', 40000, null]]);
  assert.equal(entries[1].href, `/reservations/${entries[1].key.split(':')[1]}`);
  assert.deepEqual([count, totalCents], [1, 40000], 'the cancelled stay is outside the total and the count');
});

test('rules 1, 5-6 — newest first by the purchase date, « À venir » while after today, the total counts what is upcoming, the header is built by the server', () => {
  const out = shape({
    today: TODAY,
    stays: [
      { id: 1, startDate: ago(30), endDate: ago(28), kind: 'reservation', finalPrice: 100, propertyName: 'A' },
      { id: 2, startDate: ahead(30), endDate: ahead(33), kind: 'reservation', finalPrice: 2000.5, propertyName: 'B' },
    ],
  });
  assert.deepEqual(out.entries.map((e) => [e.key, e.statusLabel]), [['reservation:2', 'À venir'], ['reservation:1', null]]);
  assert.equal(out.entries[0].dateLabel.endsWith('· 3 nuits'), true);
  assert.equal(out.summaryLabel, '2 achats · 2 100,50 €');
});

test('rule 7 — a cancelled purchase stays in the list with « Annulé » and counts for nothing; a no-show is « Absent » and still counts', () => {
  const out = shape({ today: TODAY, plugin: [line({ key: 'b:1', status: 'cancelled' }), line({ key: 'b:2', status: 'noShow', date: ago(4) })] });
  assert.deepEqual(out.entries.map((e) => [e.statusLabel, e.countedInTotal]), [['Annulé', false], ['Absent', true]]);
  assert.equal(out.totalCents, 5000);
});

test('rules 3, 6 — a purchase inside a stay is a sub-line shown with its amount and not added again; a purchase added on top is added', () => {
  const out = shape({
    today: TODAY,
    stays: [{ id: 1, startDate: ago(10), endDate: ago(8), kind: 'reservation', finalPrice: 400, propertyName: 'A' }],
    plugin: [
      line({ key: 'resource-booking:1', date: ago(9), amountCents: 5000, parentRef: 'reservation:1', parentIncludes: true }),
      line({ key: 'guest-order:3', kind: 'order', kindLabel: 'Boutique', date: ago(9), amountCents: 1800, parentRef: 'reservation:1', parentIncludes: true }),
      line({ key: 'extra:1', date: ago(9), amountCents: 700, parentRef: 'reservation:1', parentIncludes: false }),
    ],
  });
  assert.equal(out.entries.length, 1);
  assert.deepEqual(out.entries[0].children.map((c) => [c.key, c.countedInTotal, c.includedLabel]), [
    ['resource-booking:1', false, 'dans le prix du séjour'], ['guest-order:3', false, 'dans le prix du séjour'], ['extra:1', true, null],
  ]);
  assert.equal(out.totalCents, 40000 + 700);
});

test('rule 2 — the sale that is the money side of a listed bath becomes its amount, not a line of its own; a sale of another origin is a « Vente » linking the booking', () => {
  const out = shape({
    today: TODAY,
    plugin: [line({ key: 'resource-booking:7', amountCents: 5000, date: ago(5) })],
    sales: [
      { id: 1, soldAt: `${ago(5)}T10:00:00.000Z`, totalCents: 6800, status: 'paid', originRef: 'resource-booking:7', noShowAt: null },
      { id: 2, soldAt: `${ago(2)}T10:00:00.000Z`, totalCents: 900, status: 'paid', originRef: 'resource-booking:99', noShowAt: null },
    ],
  });
  assert.deepEqual(out.entries.map((e) => [e.kindLabel, e.amountCents, e.href]), [['Vente', 900, '/passages/99'], ['Séance', 6800, '/passages/1']]);
  assert.equal(out.totalCents, 7700);
  const cancelled = shape({ today: TODAY, plugin: [line({ key: 'resource-booking:7' })], sales: [{ id: 1, soldAt: ago(5), totalCents: 6800, status: 'cancelled', originRef: 'resource-booking:7', noShowAt: null }] });
  assert.deepEqual([cancelled.entries[0].statusLabel, cancelled.totalCents], ['Annulé', 0]);
});

test('rule 8 — no purchase: an empty list and a header of zero', () => {
  const out = shape({ today: TODAY });
  assert.deepEqual([out.count, out.totalCents, out.entries, out.summaryLabel], [0, 0, [], '0 achat · 0,00 €']);
});

test('rule 17 — the plugins\' lines come through the host: a live plugin adds its lines, a disabled one none, a throwing one marks the list incomplete and the rest renders', () => {
  const db = testDb();
  const clientId = client(db, { email: 'Marie@Example.test ' });
  reservation(db, { clientId, startDate: ago(9), finalPrice: 100 });
  let received;
  fake('fake-bath', (args) => { received = args; return [line({ key: 'resource-booking:1' })]; });
  const withBath = purchasesModel.create(db).purchasesOf(clientId);
  assert.deepEqual(withBath.entries.map((e) => e.kindLabel), ['Séance', 'Séjour']);
  assert.deepEqual([received.clientId, received.email, received.emails], [clientId, 'marie@example.test', ['marie@example.test']]);
  assert.equal(withBath.incomplete, false);
  registry.reset();
  fake('fake-bath', () => [line()], { live: false });
  assert.deepEqual(purchasesModel.create(db).purchasesOf(clientId).entries.map((e) => e.kindLabel), ['Séjour']);
  registry.reset();
  fake('fake-bath', () => { throw new Error('boom'); });
  const originalError = console.error;
  console.error = () => {};
  const broken = purchasesModel.create(db).purchasesOf(clientId);
  console.error = originalError;
  assert.deepEqual([broken.entries.length, broken.incomplete], [1, true]);
  assert.equal(purchasesModel.create(db).purchasesOf(999999), null);
});

test('rules 2-3 — the bath provider: an outside session is a line linking its fiche, a session of a stay is a sub-line included in the stay, a no-show is « Absent »', { skip: skipWithout(['hourly-resources']) }, () => {
  const db = testDb({ plugins: ['hourly-resources'] });
  const clientId = client(db);
  const stayId = reservation(db, { clientId, startDate: ago(20), finalPrice: 500 });
  const resourceId = insertRow(db, 'resources', { name: 'Bain nordique', priceType: 'per_hour', price: 50 });
  const book = (over) => insertRow(db, 'resource_bookings', { resourceId, date: ago(8), startTime: '18:30', endTime: '19:30', totalPrice: 50, ...over });
  const outside = book({ clientId });
  const absent = book({ clientId, date: ago(6), noShowAt: `${ago(6)} 19:00:00` });
  const inStay = book({ reservationId: stayId, clientId: null, date: ago(19) });
  const out = shape({ today: TODAY, stays: [{ id: stayId, startDate: ago(20), endDate: ago(17), kind: 'reservation', finalPrice: 500, propertyName: 'A' }], plugin: bath.createClientLinks(db).purchases({ clientId }) });
  assert.deepEqual(out.entries.map((e) => [e.key, e.statusLabel]), [[`resource-booking:${absent}`, 'Absent'], [`resource-booking:${outside}`, null], [`reservation:${stayId}`, null]]);
  assert.equal(out.entries[1].href, `/passages/${outside}`);
  assert.ok(out.entries[1].dateLabel.endsWith('· 18 h 30'));
  assert.deepEqual(out.entries[2].children.map((c) => [c.key, c.includedLabel]), [[`resource-booking:${inStay}`, 'dans le prix du séjour']]);
  assert.equal(out.totalCents, 50000 + 5000 + 5000);
});

test('rules 2-3 — the shop provider: live orders are sub-lines of their stay or session, a cancelled one is struck, an order awaiting its payment is no purchase', { skip: skipWithout(['hourly-resources', 'guest-app']) }, () => {
  const db = testDb({ plugins: ['hourly-resources', 'guest-app'] });
  const clientId = client(db);
  const stayId = reservation(db, { clientId, startDate: ago(10), finalPrice: 400 });
  const resourceId = insertRow(db, 'resources', { name: 'Bain', priceType: 'per_hour', price: 50 });
  const bookingId = insertRow(db, 'resource_bookings', { resourceId, clientId, date: ago(3), startTime: '18:00', endTime: '19:00', totalPrice: 50 });
  const order = (over) => insertRow(db, 'guest_orders', { payment: 'note', status: 'confirmed', linesJson: JSON.stringify([{ title: 'Planche', total: 18 }, { title: 'Cidre', total: 6 }]), total: 18, createdAt: `${ago(2)}T10:00:00.000Z`, ...over });
  const onStay = order({ reservationId: stayId });
  const onBath = order({ resourceBookingId: bookingId, status: 'delivered' });
  order({ reservationId: stayId, status: 'awaiting_payment' });
  const gone = order({ reservationId: stayId, status: 'cancelled' });
  order({ reservationId: reservation(db), status: 'confirmed' });
  const shopRows = shop.createClientPurchases(db)({ keys: [`reservation:${stayId}`, `resource-booking:${bookingId}`] });
  assert.deepEqual(shopRows.map((r) => r.key).sort(), [`guest-order:${gone}`, `guest-order:${onBath}`, `guest-order:${onStay}`].sort());
  const shopMine = shopRows.find((r) => r.key === `guest-order:${onStay}`);
  assert.deepEqual([shopMine.title, shopMine.amountCents, shopMine.href, shopMine.parentRef, shopMine.parentIncludes], [`Commande n° ${onStay} · Planche +1`, 1800, `/commandes-app?order=${onStay}`, `reservation:${stayId}`, true]);
  assert.equal(shopRows.find((r) => r.key === `guest-order:${gone}`).status, 'cancelled');
});

test('rule 2 — the voucher provider: matched by e-mail (case and spaces ignored) with the client\'s address or a merged one, paid amount, the voucher\'s fiche, cancelled struck, never without an address', { skip: skipWithout(['gift-vouchers']) }, () => {
  const db = testDb({ plugins: ['gift-vouchers'] });
  const order = (over) => insertRow(db, 'gift_voucher_orders', {
    amountCents: 9000, recipientFirstName: 'Paul', recipientLastName: 'Martin', email: 'Charlotte@Exemple.fr', source: 'site', state: 'issued', createdAt: `${ago(4)}T09:00:00.000Z`, ...over,
  });
  let n = 0;
  const voucher = (orderId, over = {}) => insertRow(db, 'gift_vouchers', {
    orderId, number: `BC-${n += 1}`, codeHash: `h${n}`, codeEncrypted: 'c', amountCents: 9000, issuedAt: ago(4), expiresOn: ahead(300), ...over,
  });
  const voucherMine = voucher(order({ discountCents: 1000 }));
  const old = voucher(order({ email: ' old@exemple.fr', recipientFirstName: '', recipientLastName: '', recipientName: 'Anne' }), { cancelledAt: `${ago(1)} 10:00:00` });
  voucher(order({ email: 'someone@else.fr' }));
  voucher(order({ state: 'pending' }));
  const provider = vouchers.createClientPurchases(db);
  assert.deepEqual(provider({ emails: [] }), []);
  const voucherRows = provider({ emails: ['charlotte@exemple.fr', 'old@exemple.fr'] });
  assert.deepEqual(voucherRows.map((r) => [r.key, r.title, r.amountCents, r.status, r.href, r.note]).sort(), [
    [`gift-voucher:${voucherMine}`, 'Bon pour Paul Martin', 8000, null, `/bons-cadeaux?bon=${voucherMine}`, 'rapproché par e-mail'],
    [`gift-voucher:${old}`, 'Bon pour Anne', 9000, 'cancelled', `/bons-cadeaux?bon=${old}`, 'rapproché par e-mail'],
  ].sort());
});
