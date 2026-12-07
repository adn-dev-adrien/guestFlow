// specs/guest-app/guest-app-bath-session-access.md rules 1, 2, 4, 5, 8 — the link of an outside booking: one per booking, created on first need and shown again, regenerated (the old link and every
// session opened from it die at once), refused for a space switched off or a booking that is gone; it proves the booking and shows nothing of the client.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BOOKING_ID, HOST, RESOURCE_ID, startBath,
} = require('./bathSessionFixtures');

async function withBath(fn, options) {
  const ctx = await startBath(options);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const LINK = `/api/resource-bookings/${BOOKING_ID}/guest-link`;
const TOKEN_URL = new RegExp(`^https://${HOST.replace(/\./g, '\\.')}/b/([A-Za-z0-9_-]{22})$`);

// The fiche's routes sit under the bookings' own path (`ctx.route`): mounted here the way the host mounts them.
function mountFiche({ app, api }) {
  app.get('/api/resource-bookings/:id/guest-link', (req, res, next) => api.bathAdmin.read(req, res, next));
  app.post('/api/resource-bookings/:id/guest-link', (req, res, next) => api.bathAdmin.regenerate(req, res, next));
  app.post('/api/resource-bookings/:id/guest-link/send-confirmation', (req, res, next) => api.bathAdmin.send(req, res, next));
}

test('rule 2: the link is created on first need, shown again, and opens the booking’s session', () => withBath(async (ctx) => {
  mountFiche(ctx);
  const first = await ctx.call('GET', LINK);
  assert.equal(first.status, 200);
  assert.match(first.body.url, TOKEN_URL);
  assert.match(first.body.qrDataUri, /^data:image\/png;base64,/);
  const again = await ctx.call('GET', LINK);
  assert.equal(again.body.url, first.body.url, 'the same link, not a new one');
  const token = first.body.url.match(TOKEN_URL)[1];
  const opened = await ctx.call('POST', '/public/v1/guest/sessions', { sessionToken: token });
  assert.equal(opened.status, 200);
  assert.deepEqual([opened.body.data.kind, opened.body.data.mode], ['session', 'before']);
}));

test('rule 2: « Régénérer le lien » — a new link; the old one and every session opened from it die at once', () => withBath(async (ctx) => {
  mountFiche(ctx);
  const old = (await ctx.call('GET', LINK)).body.url.match(TOKEN_URL)[1];
  await ctx.call('POST', '/public/v1/guest/sessions', { sessionToken: old });
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 200);
  const next = (await ctx.call('POST', LINK, { regenerate: true })).body.url.match(TOKEN_URL)[1];
  assert.notEqual(next, old);
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 401, 'the session of the old link is dead');
  const refused = await ctx.call('POST', '/public/v1/guest/sessions', { sessionToken: old });
  assert.deepEqual([refused.status, refused.body.error.code], [404, 'CODE_NOT_FOUND']);
  assert.equal((await ctx.call('POST', '/public/v1/guest/sessions', { sessionToken: next })).status, 200);
}));

test('rule 1: a space switched off has no link, no e-mail variable and no session', () => withBath(async (ctx) => {
  mountFiche(ctx);
  const token = ctx.token();
  ctx.spaces.save(RESOURCE_ID, { enabled: false }, new Date());
  const fiche = await ctx.call('GET', LINK);
  assert.deepEqual([fiche.status, fiche.body.code], [409, 'SPACE_OFF']);
  assert.equal(ctx.api.sessionAppUrl(BOOKING_ID), '', 'the confirmation e-mail carries no link');
  assert.equal((await ctx.call('POST', '/public/v1/guest/sessions', { sessionToken: token })).status, 404);
}));

test('rule 8: a cancelled or deleted booking, or a space switched off meanwhile, kills the session on its next request', () => withBath(async (ctx) => {
  await ctx.open();
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 200);
  ctx.spaces.save(RESOURCE_ID, { enabled: false }, new Date());
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 401, 'space off');
  ctx.spaces.save(RESOURCE_ID, { enabled: true }, new Date());
  await ctx.open();
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 200);
  ctx.state.booking = null;
  const gone = await ctx.call('GET', '/public/v1/guest/me');
  assert.deepEqual([gone.status, gone.body.error.code], [401, 'SESSION_EXPIRED']);
  assert.equal((await ctx.call('POST', '/public/v1/guest/sessions', { sessionToken: ctx.token() })).status, 404, 'a deleted booking’s link reads like an unknown code');
}));

test('rule 5: the link proves the booking — no name asked, and nothing of the client, the amounts or another booking reaches the app', () => withBath(async (ctx) => {
  await ctx.open();
  const me = await ctx.call('GET', '/public/v1/guest/me');
  const text = JSON.stringify(me.body);
  ['marie@example.test', '0600000000', 'clientEmail', 'saleRef', 'totalPrice'].forEach((word) => assert.equal(text.includes(word), false, word));
  assert.equal(me.body.data.guest.firstName, 'Marie');
}));

test('rule 4: « Envoyer la confirmation » sends template A to the booking’s client; without an address it is refused', () => withBath(async (ctx) => {
  mountFiche(ctx);
  const sent = await ctx.call('POST', `${LINK}/send-confirmation`);
  assert.deepEqual([sent.status, sent.body.sent, sent.body.email], [200, true, 'marie@example.test']);
  assert.deepEqual(ctx.state.confirmations, [{ bookingId: BOOKING_ID, to: 'marie@example.test' }]);
  ctx.state.booking = { ...ctx.state.booking, clientEmail: '' };
  const refused = await ctx.call('POST', `${LINK}/send-confirmation`);
  assert.deepEqual([refused.status, refused.body.code], [409, 'NO_EMAIL']);
  assert.equal(ctx.state.confirmations.length, 1, 'nothing is sent automatically, and nothing without an address');
}));
