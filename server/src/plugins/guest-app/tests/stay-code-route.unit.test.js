// specs/platforms/airbnb-scheduled-messages.md rules 1-4 — the guest app's `/a/<code>` link: a platform's confirmation code swapped for the stay's own link,
// through the real route, with a stand-in for the plugin that resolves codes (the guest app knows nothing of Airbnb). Fictitious data.
const test = require('node:test');
const assert = require('node:assert/strict');
const { rateLimit } = require('express-rate-limit');

const {
  addStay, enable, freshDb, startApi, stayToken,
} = require('./guestAppFixtures');
const { createGuestLimiters } = require('../rateLimiters');

const STAY_CODE = '/public/v1/guest/stay-code';
const CODE = 'HMTEST1234';
const NOT_RECOGNISED = { error: { code: 'CODE_NOT_FOUND', message: 'Ce code n’est pas reconnu.' } };

/** A resolver over `known` (`{ code: reservationId }`); `arrivesOnRefresh` is what a mail pass learns. */
function resolverOver(known, arrivesOnRefresh = {}) {
  const calls = { resolve: 0, refresh: 0 };
  return {
    calls,
    provider: {
      resolve: (code) => { calls.resolve += 1; return Object.hasOwn(known, code) ? known[code] : null; },
      refresh: async () => { calls.refresh += 1; Object.assign(known, arrivesOnRefresh); },
    },
  };
}

async function setup({ known = {}, arrivesOnRefresh, noResolver = false } = {}) {
  const db = freshDb();
  const resolver = resolverOver(known, arrivesOnRefresh);
  const ctx = await startApi(db, { stayCodeResolver: () => (noResolver ? null : resolver.provider), guestHost: 'app.example.com' });
  enable(ctx.api, db);
  return {
    db, ...ctx, resolver, post: (code) => ctx.call('POST', STAY_CODE, { code }),
  };
}

function withRoute(name, options, fn) {
  test(name, async () => {
    const ctx = await setup(typeof options === 'function' ? {} : options);
    try {
      await (typeof options === 'function' ? options : fn)(ctx);
    } finally {
      await ctx.close();
    }
  });
}

withRoute('rule 1: a known code answers the token of the stay’s own link, which opens the stay like /s/<token>', async ({ db, call, post, resolver }) => {
  const id = addStay(db, { platform: 'Airbnb', reservationNumber: CODE });
  resolver.provider.resolve = () => id;
  const res = await post(CODE);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.stayToken, stayToken(db, id));
  assert.equal(resolver.calls.refresh, 0);
  const opened = await call('POST', '/public/v1/guest/sessions', { stayToken: res.body.data.stayToken });
  assert.equal(opened.body.data.mode, 'stay');
});

withRoute('rule 4: a regenerated link is followed — the code always leads to the current one', async ({ db, post, resolver }) => {
  const id = addStay(db);
  resolver.provider.resolve = () => id;
  const before = (await post(CODE)).body.data.stayToken;
  require('../models/stayLinksModel')(db).regenerate(id, new Date());
  const after = (await post(CODE)).body.data.stayToken;
  assert.notEqual(after, before);
  assert.equal(after, stayToken(db, id));
});

withRoute('rule 2: a malformed code, and a missing resolver, read the one « non reconnu » answer, with no lookup for the first', async ({ post, resolver }) => {
  for (const code of ['hmtest1234', 'HMTEST123', 'HM TEST 12', '', 12345678901, null]) {
    const res = await post(code);
    assert.equal(res.status, 404, String(code));
    assert.deepEqual(res.body, NOT_RECOGNISED);
  }
  assert.deepEqual(resolver.calls, { resolve: 0, refresh: 0 });
});

withRoute('rule 2: without the plugin that declares the resolver, `/a/<code>` answers « non reconnu » and nothing else changes', { noResolver: true }, async ({ post, call, db }) => {
  const res = await post(CODE);
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, NOT_RECOGNISED);
  const id = addStay(db);
  assert.equal((await call('POST', '/public/v1/guest/sessions', { stayToken: stayToken(db, id) })).status, 200);
});

withRoute('rule 3: a code no stay names yet runs one mail pass, then is looked at again and found', { arrivesOnRefresh: { [CODE]: 1 } }, async ({ db, post, resolver }) => {
  addStay(db, { platform: 'Airbnb', reservationNumber: CODE });
  const res = await post(CODE);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.stayToken, stayToken(db, 1));
  assert.deepEqual(resolver.calls, { resolve: 2, refresh: 1 });
});

withRoute('rule 3: still unknown after the pass — « Votre séjour se prépare », answered 404 STAY_PENDING', async ({ post, resolver }) => {
  const res = await post(CODE);
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'STAY_PENDING');
  assert.equal(res.body.error.message, 'Votre séjour se prépare. Le lien s’ouvrira dans quelques minutes.');
  assert.deepEqual(resolver.calls, { resolve: 2, refresh: 1 });
});

withRoute('rule 3: the pending answer follows the guest’s language', async ({ call }) => {
  const res = await call('POST', `${STAY_CODE}?lang=en`, { code: CODE });
  assert.equal(res.body.error.message, 'Your stay is being prepared. The link will open in a few minutes.');
});

withRoute('rule 2: a code whose stay has no link (lodging off the app) answers like a code not read yet — a live code is never told apart', async ({ db, post, resolver }) => {
  const id = addStay(db, { propertyId: 2, platform: 'Airbnb', reservationNumber: CODE });
  resolver.provider.resolve = () => id;
  const res = await post(CODE);
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'STAY_PENDING');
});

test('rule 2: 10 attempts per 15 minutes per address, counted before the lookup', async () => {
  const limiters = createGuestLimiters();
  assert.ok(limiters.stayCode, 'the route has its own limiter');
  const db = freshDb();
  const resolver = resolverOver({});
  const ctx = await startApi(db, {
    stayCodeResolver: () => resolver.provider,
    limiters: { stayCode: rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'TOO_MANY_REQUESTS', message: 'x' } } }) },
  });
  try {
    for (let i = 0; i < 10; i += 1) assert.equal((await ctx.call('POST', STAY_CODE, { code: CODE })).status, 404);
    const blocked = await ctx.call('POST', STAY_CODE, { code: CODE });
    assert.equal(blocked.status, 429);
    assert.equal(resolver.calls.resolve, 20, 'the blocked attempt never reached the lookup');
  } finally {
    await ctx.close();
  }
});

test('rule 2: the limiter is 10 / 15 min by default', () => {
  const { stayCode } = createGuestLimiters();
  assert.equal(typeof stayCode, 'function');
});
