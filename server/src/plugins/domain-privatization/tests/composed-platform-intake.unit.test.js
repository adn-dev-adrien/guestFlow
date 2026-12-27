// specs/platforms/grouped-platform-listings.md rules 20-22 — what the platform statement and the intake plugins do to a composed fiche: the options adjustment matches a line by
// its property, a party changed without a composition is placed afresh (never when placed by hand), teens count as children, and a platform's cleaning fee adds no stay-level line.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'airbnb-intake', 'gites-de-france-intake'])) {
  const fx = require('./saveFixture');
  const placementRules = require('../placement');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { adjustOptionLines } = require('../../../domains/reservations/utils/platformOptionsAdjustment');
  const { refreshDirectChannels } = require('../../../domains/catalogue/utils/platformNameFormat');

  const { db } = fx;
  test.before(() => {
    fx.install();
    db.prepare("INSERT OR IGNORE INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform, platformTakesDeposit) VALUES ('Booking', 0, 0, 0)").run();
    refreshDirectChannels(db);
  });
  const user = { email: 'admin@example.test' };
  let offset = 0;
  const range = () => { offset += 4; return { startDate: fx.inDays(300 + offset), endDate: fx.inDays(302 + offset) }; };
  const create = (extra = {}) => {
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ ...range(), ...extra }), user, query: {} }, res);
    return res;
  };
  const update = async (id, patch) => {
    const res = fx.fakeRes();
    const stored = db.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(id);
    const { stayComposition, ...bare } = fx.body(stored);
    await reservationsController.update({ params: { id: String(id) }, body: { ...bare, id, ...patch }, user, query: {} }, res);
    return res;
  };
  const placedOf = (id) => db.prepare('SELECT propertyId, adults, children, babies FROM privatization_properties WHERE reservationId = ? ORDER BY propertyId').all(id);
  const sumOf = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

  // Rule 20 — two properties sell the same article « Ménage » (id 7) at 30 €.
  const lineOf = (propertyId, offered = false) => ({
    optionId: 7, propertyId, title: 'Ménage', offered, isCustom: false, quantity: 1, collectAt: 'platform', totalPrice: offered ? 0 : 30, originalTotalPrice: 30,
  });
  const quoteOf = (lines) => ({
    optionLines: lines.options.map((entry) => lineOf(entry.propertyId, Boolean(Number(entry.offered)))).concat(lines.customOptions.map((c) => ({
      isCustom: true, offered: Boolean(c.offered), collectAt: 'platform', totalPrice: c.offered ? 0 : Number(c.amount),
    }))),
  });
  const bothProperties = () => ({ options: [{ optionId: 7, propertyId: 1, quantity: 1 }, { optionId: 7, propertyId: 2, quantity: 1 }], customOptions: [], offeredOptionIds: [] });

  test('rule 20 — offering a statement line flips the line of its property only, never the same article on the other properties', () => {
    const lines = bothProperties();
    const result = adjustOptionLines({
      optionsAmount: 30, quote: quoteOf(lines), lines, catalogue: [], platformLabel: 'Booking', requote: (next) => quoteOf(next),
    });
    // The statement counts 30 € of options: the first « Ménage » of 30 € goes offered, the second stays paid.
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.lines.options.map((entry) => [entry.propertyId, Boolean(entry.offered)]), [[1, true], [2, false]]);
    assert.deepEqual(result.lines.offeredOptionIds, [], 'no article-wide offer');
  });

  test('rule 20 — a line the server added (no posted entry) is posted with its own property to carry the flag', () => {
    const lines = { options: [{ optionId: 7, propertyId: 1, quantity: 1, offered: 1 }], customOptions: [], offeredOptionIds: [] };
    const quote = { optionLines: [lineOf(1, true), lineOf(2)] };
    const result = adjustOptionLines({
      optionsAmount: 0,
      quote,
      lines,
      catalogue: [],
      platformLabel: 'Booking',
      requote: (next) => ({ optionLines: [lineOf(1, true), lineOf(2, next.options.some((entry) => entry.propertyId === 2 && Number(entry.offered)))] }),
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.lines.options.map((entry) => [entry.propertyId, Boolean(entry.offered)]), [[1, true], [2, true]]);
  });

  test('rule 20 — an article the statement adds is sold on the lead property', () => {
    const lines = { options: [], customOptions: [], offeredOptionIds: [] };
    const result = adjustOptionLines({
      optionsAmount: 40,
      quote: { optionLines: [] },
      lines,
      catalogue: [{ id: 9, title: 'Petit déjeuner', price: 40, priceType: 'per_stay', autoEnabled: 0 }],
      platformLabel: 'Booking',
      leadPropertyId: 2,
      requote: (next) => ({ optionLines: next.options.map(() => ({ isCustom: false, collectAt: 'platform', totalPrice: 40 })) }),
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.lines.options, [{ optionId: 9, quantity: 1, inComplement: 0, propertyId: 2 }]);
  });

  test('rule 21 — a party changed with no composition is placed afresh on the stored properties', async () => {
    const created = create({ platform: 'Booking' });
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
    const res = await update(created.body.id, { platform: 'Booking', adults: 5, children: 1, babies: 0 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const placed = placedOf(created.body.id);
    assert.deepEqual([sumOf(placed, 'adults'), sumOf(placed, 'children'), sumOf(placed, 'babies')], [5, 1, 0]);
    const row = db.prepare('SELECT adults, children FROM reservations WHERE id = ?').get(created.body.id);
    assert.deepEqual([row.adults, row.children], [5, 1]);
  });

  test('rule 21 — a placement by hand keeps today\'s refusal', async () => {
    const created = create({ stayComposition: { ...fx.FULL.stayComposition, byHand: true } });
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
    const res = await update(created.body.id, { adults: 5, children: 1, babies: 0 });
    assert.equal(res.statusCode, 400, JSON.stringify(res.body));
    assert.ok(['UNPLACED', 'OVER_PLACED'].includes(res.body.code), res.body.code);
  });

  test('rule 22 — teens are placed as children on a composed fiche', async () => {
    assert.deepEqual(placementRules.partyOf({ adults: 2, children: 1, teens: 2, babies: 1 }), { adults: 2, children: 3, babies: 1 });
    const created = create();
    const res = await update(created.body.id, { adults: 6, children: 1, teens: 2, babies: 0 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const placed = placedOf(created.body.id);
    assert.deepEqual([sumOf(placed, 'adults'), sumOf(placed, 'children')], [6, 3]);
    const row = db.prepare('SELECT children, teens FROM reservations WHERE id = ?').get(created.body.id);
    assert.deepEqual([row.children, row.teens], [3, 0]);
  });

  // Rule 22 — the Airbnb and Gîtes de France cleaning fee.
  const airbnb = require('../../airbnb-intake/tests/serviceFixtures');
  const airbnbFixtures = require('../../airbnb-intake/tests/fixtures');
  const gdf = require('../../gites-de-france-intake/tests/serviceFixtures');
  const gdfFixtures = require('../../gites-de-france-intake/tests/fixtures');

  const airbnbRun = async (composed) => {
    const { bookingMail, WITH_CLEANING } = airbnbFixtures;
    const updates = [];
    // date-literal-ok: the mail's own dates and the service's pinned clock, never compared with today
    const { service } = airbnb.setup([airbnb.mail({ authenticated: true, subject: 'Réservation confirmée : Camille Martin arrive le 9 oct.', text: bookingMail(WITH_CLEANING), sentAt: '2026-09-10T08:00:00.000Z', receivedAt: '2026-09-10T08:00:00.000Z' })], {
      propertyOptions: () => [{ id: 7, title: 'Ménage', autoOptionType: 'cleaning', price: 80, autoEnabled: 0 }],
      core: {
        updateReservation: (id, patch) => { updates.push(patch); return { status: 200, body: { ok: true } }; },
        suggestBeds: () => ({ singleBeds: 5, doubleBeds: 4 }),
        platformCommission: ({ gross, payout, touristTax }) => Math.round((gross + touristTax - payout) * 100) / 100,
        touristTaxMode: () => 'platform_reversed',
        composesStay: () => composed,
      },
      now: () => new Date('2026-09-10T09:00:00.000Z'), // date-literal-ok: the service's pinned clock
    });
    await service.runPass();
    return updates[0];
  };

  test('rule 22 — Airbnb\'s cleaning fee adds a cleaning line on a one-property fiche, none on a composed one: it stays in the statement\'s options amount', async () => {
    const single = await airbnbRun(false);
    assert.deepEqual(single.options, [{ optionId: 7, quantity: 1, inComplement: 0 }]);
    const composed = await airbnbRun(true);
    assert.deepEqual(composed.options, []);
    assert.deepEqual(composed.customOptions, []);
    assert.equal(composed.platformOptionsAmount, 80);
    assert.equal(composed.platformGrossAmount, single.platformGrossAmount);
  });

  test('rule 22 — the Gîtes de France cleaning supplement adds no stay-level line on a composed fiche', async () => {
    // date-literal-ok: the mail's own dates and the service's pinned clock, never compared with today
    const mail = { messageId: '<m1>', receivedAt: '2026-10-14T16:32:00.000Z', text: gdfFixtures.withTotals(gdfFixtures.BOOKING_MAIL, { net: '455.00', options: '80.00', total: '535.00' }) };
    const single = gdf.setup({ mails: [mail] });
    await single.service.runPass();
    assert.deepEqual(single.calls.updates[0].patch.options.map((o) => o.optionId), [8, 7]);
    const composed = gdf.setup({ mails: [mail], composed: true });
    assert.equal((await composed.service.runPass()).applied, 1);
    assert.deepEqual(composed.calls.updates[0].patch.options.map((o) => o.optionId), [8], 'the stored lines stay, no cleaning is added');
    assert.equal(composed.calls.updates[0].patch.platformOptionsAmount, 80);
  });
}
