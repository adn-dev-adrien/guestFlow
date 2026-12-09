// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 11-14 — « Venir au domaine » has its own switch per lodging and per bath, whatever « Pratique » does:
// the four combinations on a stay and on a bath session, the J-2 e-mail's route line, the demo, and the catalogues.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');
const stayModules = require('../modules');
const bathModules = require('../bathModules');
const { setEstate, startApi } = require('./guestAppFixtures');
const { stayAppEmailContext } = require('../emailContext');
const { RESOURCE_ID, startBath, move } = require('./bathSessionFixtures');

const { db, openArrival, wallClockToDate, addDaysToIsoDate } = fx;
const URL = '/public/v1/guest';
const ESTATE = { name: 'Domaine Solio, Satillieu', position: '45.1615892, 4.6299588', placeId: 'ChIJQ54WMBRt9UcR9apn9d21DnM' };
const PLACE = {
  category: 'boulangerie', nameFr: 'Maison Roux', commune: 'Satillieu', position: '45.15123, 4.6163', driveMinutes: 4,
};
const COMBINATIONS = [[true, true], [true, false], [false, true], [false, false]];

const withModules = (catalogue, stored, over) => catalogue.readModules(stored).map((m) => (over[m.key] === undefined ? m : { ...m, on: over[m.key] }));

async function openStay(modules) {
  setEstate(db, ESTATE);
  const probe = addDaysToIsoDate(fx.todayIso(), 3);
  const ctx = await openArrival({ daysAhead: 3, now: wallClockToDate(addDaysToIsoDate(probe, -2), '09:00') });
  createLodgingsModel(db).save(ctx.propertyId, { modules: withModules(stayModules, null, modules) });
  return ctx;
}

test('rule 12: Pratique × Venir au domaine on a stay — the card follows its own switch only', async () => {
  for (const [pratique, card] of COMBINATIONS) {
    // eslint-disable-next-line no-await-in-loop
    const ctx = await openStay({ places: pratique, comeToEstate: card });
    try {
      // eslint-disable-next-line no-await-in-loop
      if (pratique) assert.equal((await ctx.call('POST', '/api/guest-app/places', { ...PLACE, nameFr: `Boulangerie ${ctx.propertyId}` })).status, 200);
      // eslint-disable-next-line no-await-in-loop
      const me = (await ctx.call('GET', `${URL}/me`)).body.data;
      assert.equal('comeToEstate' in me, card, `Pratique ${pratique ? 'on' : 'off'}, card ${card ? 'on' : 'off'}`);
      assert.equal(me.tiles.some((t) => t.key === 'places'), pratique, 'and the Pratique tile only follows its own switch');
      assert.equal(me.modules === undefined || !me.modules.some((m) => m.key === 'comeToEstate'), true, 'the card is not a tile nor an entry of the modules');
    } finally {
      // eslint-disable-next-line no-await-in-loop
      await ctx.close();
    }
  }
});

test('rule 11: on by default — a lodging that never saved its modules shows the card, and the catalogue offers it without a tile', async () => {
  const ctx = await openStay({});
  try {
    assert.ok((await ctx.call('GET', `${URL}/me`)).body.data.comeToEstate);
  } finally { await ctx.close(); }
  const entry = stayModules.MODULES.find((m) => m.key === 'comeToEstate');
  assert.deepEqual([entry.on, entry.label.fr, entry.hint, entry.unmet], [true, 'Venir au domaine', 'Une carte sur l’accueil, de deux jours avant l’arrivée jusqu’à l’arrivée. Pas de tuile.', 'Sans carte tant que le nom et la position manquent (Paramètres › Établissement).']);
  assert.equal(stayModules.PREREQUISITES.comeToEstate({ destination: true }), true);
  assert.equal(stayModules.PREREQUISITES.comeToEstate({ destination: false }), false);
  assert.equal(stayModules.cardOn(null), true);
  assert.equal(stayModules.cardOn([{ key: 'comeToEstate', on: false, order: 0 }]), false);
  assert.deepEqual(stayModules.tileEntries(null, { gateAccess: true }, 'stay').map((t) => t.key).includes('comeToEstate'), false);
  assert.equal(bathModules.cardOn(null), true);
  assert.equal(bathModules.MODULES.find((m) => m.key === 'comeToEstate').on, true);
});

test('rule 11: a stored list written before the module existed gets it, on, next to its neighbour', () => {
  const stored = stayModules.defaultModules().filter((m) => m.key !== 'comeToEstate').map((m, order) => ({ ...m, on: false, order }));
  const read = stayModules.readModules(stored);
  assert.equal(read.length, stayModules.MODULE_KEYS.length);
  const at = read.findIndex((m) => m.key === 'comeToEstate');
  assert.deepEqual([read[at].on, read[at - 1].key], [true, 'places']);
});

test('rule 12: an incomplete destination shows no card, whatever the switch', async () => {
  const ctx = await openStay({ comeToEstate: true });
  try {
    setEstate(db, { name: '' });
    assert.equal('comeToEstate' in (await ctx.call('GET', `${URL}/me`)).body.data, false);
    setEstate(db, ESTATE);
    assert.ok((await ctx.call('GET', `${URL}/me`)).body.data.comeToEstate);
  } finally { await ctx.close(); }
});

test('rule 13: the J-2 e-mail’s route line follows the stay’s lodging switch and the destination', async () => {
  const on = await openStay({ comeToEstate: true });
  try {
    assert.equal(on.api.estateRouteFor(on.stayId), true);
    const flags = stayAppEmailContext({ stayUrl: 'https://sejour.example.test/s/abc', gateUrl: null, destination: on.api.estateRouteFor(on.stayId) }).flags;
    assert.equal(flags.hasStayAppRoute, true);
    createLodgingsModel(db).save(on.propertyId, { modules: withModules(stayModules, null, { comeToEstate: false }) });
    assert.equal(on.api.estateRouteFor(on.stayId), false, 'the lodging switched the card off: the mail never links to it');
    createLodgingsModel(db).save(on.propertyId, { modules: withModules(stayModules, null, { comeToEstate: true }) });
    setEstate(db, { position: '' });
    assert.equal(on.api.estateRouteFor(on.stayId), false, 'no position: no route line');
    assert.equal(on.api.estateRouteFor(999999), false, 'a stay that is gone');
  } finally { await on.close(); }
});

test('rule 12: Pratique × Venir au domaine on a « Mon bain » session', async () => {
  for (const [, card] of COMBINATIONS) {
    // eslint-disable-next-line no-await-in-loop
    const ctx = await startBath({ modules: withModules(bathModules, null, { comeToEstate: card }) });
    try {
      setEstate(ctx.db, ESTATE);
      move(ctx, '2099-07-07', '16:30');
      // eslint-disable-next-line no-await-in-loop
      await ctx.open();
      // eslint-disable-next-line no-await-in-loop
      const me = (await ctx.call('GET', `${URL}/me`)).body.data;
      assert.equal('comeToEstate' in me, card);
      // eslint-disable-next-line no-await-in-loop
      assert.equal('comeToEstate' in (await ctx.call('GET', `${URL}/me/session`)).body.data, card, 'the minute read of « Ma séance » too');
      assert.equal(me.tiles.some((t) => t.key === 'comeToEstate'), false);
    } finally {
      // eslint-disable-next-line no-await-in-loop
      await ctx.close();
    }
  }
});

test('rule 14: a demo session follows the module of the place it shows — a lodging and a bath', async () => {
  setEstate(db, ESTATE);
  const ctx = await startApi(db, { guestHost: 'sejour.example.test' });
  const teardown = fx.livePlugins(ctx.api, { card: fx.fakeProvider() });
  try {
    createLodgingsModel(db).save(9701, { enabled: true });
    const link = createDemoLinkModel(db).ensure(ctx.clock.now);
    await ctx.call('POST', `${URL}/sessions/demo`, { demoToken: link.token });
    const seen = async () => {
      await ctx.call('POST', `${URL}/sessions/demo/switch`, { propertyId: 9701, moment: 'preArrival' });
      return 'comeToEstate' in (await ctx.call('GET', `${URL}/me`)).body.data;
    };
    assert.equal(await seen(), true);
    createLodgingsModel(db).save(9701, { modules: withModules(stayModules, null, { comeToEstate: false }) });
    assert.equal(await seen(), false, 'the lodging switched its card off: the demo shows none');
  } finally { await ctx.close(); teardown(); }

  const bath = await startBath({ modules: withModules(bathModules, null, { comeToEstate: false }) });
  try {
    setEstate(bath.db, ESTATE);
    createLodgingsModel(bath.db).save(1, { enabled: true });
    const link = createDemoLinkModel(bath.db).ensure(bath.clock.now);
    assert.equal((await bath.call('POST', `${URL}/sessions/demo`, { demoToken: link.token })).status, 200);
    const shows = async () => {
      assert.equal((await bath.call('POST', `${URL}/sessions/demo/switch`, { resourceId: RESOURCE_ID, moment: 'preArrival' })).status, 200);
      return 'comeToEstate' in (await bath.call('GET', `${URL}/me`)).body.data;
    };
    assert.equal(await shows(), false);
    bath.spaces.save(RESOURCE_ID, { modules: withModules(bathModules, null, { comeToEstate: true }) }, new Date('2099-01-01T00:00:00Z'));
    assert.equal(await shows(), true);
  } finally { await bath.close(); }
});
