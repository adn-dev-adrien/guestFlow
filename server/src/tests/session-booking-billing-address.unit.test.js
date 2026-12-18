// specs/resources/session-booking-billing-address.md — the billing address of a session booked on the site: judged by the shared module (rule 3), asked only when something is due (2),
// carried to the client record (6) and the booking (7), and sent to Qonto with its country (7).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');
const { readBilling } = require('../shared/billingAddress');

const ADDRESS = { street: '3 rue des Lilas', postcode: '07000', city: 'Privas', country: 'FR' };

test('rule 3 — `readBilling` with `name: false`: France wants 5 digits, Belgique accepts 1000, a text over 200 characters is refused, the name is not asked', () => {
  const noName = { name: false };
  assert.deepEqual(readBilling(ADDRESS, noName), { ok: true, value: ADDRESS });
  const short = readBilling({ ...ADDRESS, postcode: '0700' }, noName);
  assert.deepEqual([short.ok, short.field], [false, 'billing.postcode']);
  assert.equal(readBilling({ ...ADDRESS, country: 'BE', postcode: '1000' }, noName).ok, true);
  const long = readBilling({ ...ADDRESS, street: 'x'.repeat(201) }, noName);
  assert.deepEqual([long.ok, long.field], [false, 'billing.street']);
  assert.equal(readBilling({ ...ADDRESS, name: undefined }).field, 'billing.name', 'the voucher form still asks the name');
  assert.equal(readBilling(null, noName).field, 'billing.street');
});

if (requirePlugins(['hourly-resources'])) {
  const fx = require('../plugins/hourly-resources/tests/outsideBookingFixture');
  const { createSessionOrdersModel } = require('../plugins/hourly-resources/sessionOrdersModel');
  const { createPublicSessionService } = require('../plugins/hourly-resources/publicSessionService');

  const bath = fx.newResource({ hourlyEveningStart: '20:00', note: 'Au feu de bois', sessionMaxPeople: 8 });
  const version = fx.publishTerms();
  const orders = createSessionOrdersModel(fx.db, { now: () => fx.NOW });
  const service = createPublicSessionService({
    db: fx.db,
    offer: fx.offer,
    orders,
    terms: fx.ctx.terms,
    payments: {
      saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled',
    },
    engine: { quote: (request) => fx.standaloneSale.quote(request) },
    suggest: () => [],
    notify: () => {},
    sendTemplate: async () => {},
    address: () => '1 chemin du Lac',
    companyName: () => 'Solio',
    basketSource: 'outsideSession',
    now: () => fx.NOW,
  });
  let day = 0;
  const confirm = (over = {}) => {
    day += 1; // one weekday per call (the weekend has its own band), so no confirmation takes another's slot
    const date = new Date(Date.parse(`${fx.DAY}T12:00:00Z`) + (Math.floor((day - 1) / 5) * 7 + ((day - 1) % 5)) * 86400000).toISOString().slice(0, 10);
    const email = `guest${day}@example.test`;
    return service.confirm({
      resourceId: bath, start: `${date}T14:00`, minutes: 120, firstName: 'Marie', lastName: 'Dupont', email, phone: '06 12 34 56 78', people: 2, termsVersionId: version.id, visitor: {}, ...over,
    });
  };
  const clientOf = (email) => fx.db.prepare('SELECT * FROM clients WHERE email = ?').get(email);
  const orderOf = (email) => fx.db.prepare('SELECT * FROM resource_session_orders WHERE email = ?').get(email);

  test('rules 2, 3 — an order with something to pay and no `billing` at all is accepted (an older connector); an incomplete or wrong one is refused with its field', async () => {
    assert.equal((await confirm()).ok, true);
    const refused = async (billing) => { const r = await confirm({ billing }); return [r.code, r.field]; };
    assert.deepEqual(await refused({ ...ADDRESS, street: '' }), ['BILLING_INVALID', 'billing.street']);
    assert.deepEqual(await refused({ ...ADDRESS, postcode: '123' }), ['BILLING_INVALID', 'billing.postcode']);
    assert.deepEqual(await refused({ ...ADDRESS, city: ' ' }), ['BILLING_INVALID', 'billing.city']);
    assert.deepEqual(await refused({ ...ADDRESS, country: 'XX' }), ['BILLING_INVALID', 'billing.country']);
    assert.deepEqual(await refused('rue'), ['BILLING_INVALID', 'billing.street']);
    assert.equal((await confirm({ billing: ADDRESS })).ok, true);
    assert.deepEqual(JSON.parse(orderOf('guest7@example.test').billing), ADDRESS, 'the order keeps what was judged');
    assert.equal(orderOf('guest2@example.test'), undefined, 'a refused confirmation holds nothing');
    assert.equal(orderOf('guest1@example.test').billing, null);
  });

  test('rule 6 — a new client carries the typed address; a known client with another address has it replaced (number emptied, the one-line address set to the street), the change traced, and the same address again writes nothing', async () => {
    await confirm({ billing: ADDRESS });
    const order = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
    assert.equal(service.paid({ ref: order.ref, linkId: 1, amountCents: order.dueCents }).effect, 'session-booked');
    const created = clientOf(order.email);
    assert.deepEqual([created.street, created.postalCode, created.city], ['3 Rue des lilas', '07000', 'Privas']);

    const known = fx.newClient({ email: 'known@example.test', firstName: 'Paul', lastName: 'Martin' });
    fx.db.prepare("UPDATE clients SET streetNumber = '8', street = 'Rue Neuve', postalCode = '69001', city = 'Lyon', address = '8 Rue Neuve' WHERE id = ?").run(known.id);
    await confirm({ email: 'known@example.test', firstName: 'Paul', lastName: 'Martin', billing: { ...ADDRESS, street: '12 chemin du Lac', country: 'BE', postcode: '1000', city: 'Bruxelles' } });
    const second = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
    service.paid({ ref: second.ref, linkId: 2, amountCents: second.dueCents });
    const replaced = clientOf('known@example.test');
    assert.deepEqual([replaced.streetNumber, replaced.street, replaced.postalCode, replaced.city, replaced.address], ['', '12 Chemin du lac', '1000', 'Bruxelles', '12 Chemin du lac']);
    const history = fx.db.prepare('SELECT source, changesJson FROM client_history WHERE clientId = ? ORDER BY id DESC').get(replaced.id);
    assert.match(history.changesJson, /Bruxelles/);
    assert.match(history.changesJson, /12 Chemin du lac/);
    assert.match(history.source, /Réservation en ligne/);
    const lines = () => fx.db.prepare('SELECT COUNT(*) AS n FROM client_history WHERE clientId = ?').get(replaced.id).n;
    const before = lines();
    await confirm({ email: 'known@example.test', firstName: 'Paul', lastName: 'Martin', billing: { ...ADDRESS, street: '12 chemin du Lac', country: 'BE', postcode: '1000', city: 'Bruxelles' } });
    const third = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
    service.paid({ ref: third.ref, linkId: 5, amountCents: third.dueCents });
    assert.equal(lines(), before);
  });

  test('rule 7 — the country is stored on the booking; a booking without one has none (the invoice then says FR)', async () => {
    await confirm({ billing: { ...ADDRESS, country: 'BE', postcode: '1000', city: 'Bruxelles' } });
    const order = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
    service.paid({ ref: order.ref, linkId: 3, amountCents: order.dueCents });
    const booking = fx.db.prepare('SELECT billingCountry FROM resource_bookings WHERE id = ?').get(orderBookingId(order.ref));
    assert.equal(booking.billingCountry, 'BE');
    assert.equal(fx.bookings.invoiceBasis(orderBookingId(order.ref)).countryCode, 'BE');
    await confirm();
    const bare = fx.db.prepare('SELECT * FROM resource_session_orders ORDER BY id DESC').get();
    service.paid({ ref: bare.ref, linkId: 4, amountCents: bare.dueCents });
    assert.equal(fx.bookings.invoiceBasis(orderBookingId(bare.ref)).countryCode, 'FR');
  });

  function orderBookingId(ref) {
    return fx.db.prepare('SELECT bookingId FROM resource_session_orders WHERE ref = ?').get(ref).bookingId;
  }

  test('rules 7, 8 — the invoice request sends the booking\'s country as Qonto\'s `country_code`, FR without one; a client with no address still goes with empty fields (the issuer\'s « . » covers them)', async () => {
    const { seed, book, card } = require('../plugins/hourly-resources/tests/standaloneBookingFixture');
    const { createInvoicing } = require('../plugins/hourly-resources/invoicing');
    const countryOf = async (country) => {
      const { model, resourceId, db } = seed();
      const calls = [];
      const issuer = {
        id: 'fake', isReady: () => true, async issue(request) { calls.push(request); return { invoiceId: 'inv', number: 'F-1', totalCents: request.expectedTotalCents, clientId: 'cli', markedPaid: true }; }, async invoiceStatus() { return 'paid'; }, async attach() { return { attachmentId: 'a' }; }, async findCardBatch() { return null; },
      };
      const invoicing = createInvoicing({ bookings: () => model, issuers: () => issuer, logger: { error() {}, warn() {} } });
      const id = book(model, resourceId);
      if (country) db.prepare('UPDATE resource_bookings SET billingCountry = ? WHERE id = ?').run(country, id);
      model.recordPayment(id, { tenders: card(12000) });
      await invoicing.issue(id);
      return calls.map((request) => [request.client.countryCode, request.client.street]);
    };
    assert.deepEqual([await countryOf('BE'), await countryOf(null)], [[['BE', '']], [['FR', '']]]);
  });

  test('rule 7 — the country is part of the Qonto client identity: a Belgian booking never reuses the French client of the same address; a French one keeps the digest it had', () => {
    const { seed, book } = require('../plugins/hourly-resources/tests/standaloneBookingFixture');
    const { model, resourceId, db } = seed();
    const id = book(model, resourceId);
    const french = model.invoiceBasis(id).clientIdentity;
    db.prepare("UPDATE resource_bookings SET billingCountry = 'FR' WHERE id = ?").run(id);
    assert.equal(model.invoiceBasis(id).clientIdentity, french);
    db.prepare("UPDATE resource_bookings SET billingCountry = 'BE' WHERE id = ?").run(id);
    assert.notEqual(model.invoiceBasis(id).clientIdentity, french);
  });
}
