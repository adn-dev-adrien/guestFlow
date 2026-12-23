// specs/guest-app/guest-app-come-to-estate.md rules 14-15 — the plugin's J-2 e-mail context: `{{stayAppRouteUrl}}` is the stay's own link opening on the « Venir au domaine »
// card, only for the app's own link while the estate has a destination (`hasStayAppRoute`), in the j7 and j2 scopes; the gate key's link never carries it.
const test = require('node:test');
const assert = require('node:assert/strict');

const { FLAGS, TOKENS, ROUTE_QUERY, stayAppEmailContext } = require('../emailContext');

const STAY = 'https://sejour.example.test/s/abc';
const GATE = 'https://portail.example.test/key';

test('rule 14: the app\'s own link plus a destination gives the route link and its flag', () => {
  const ctx = stayAppEmailContext({ stayUrl: STAY, gateUrl: GATE, destination: true });
  assert.equal(ROUTE_QUERY, '?ouvrir=venir');
  assert.equal(ctx.tokens.stayAppRouteUrl, `${STAY}?ouvrir=venir`);
  assert.equal(ctx.flags.hasStayAppRoute, true);
  assert.equal(ctx.tokens.stayAppUrl, STAY, 'the plain link is unchanged');
});

test('rule 14: no destination, or only the gate key\'s link, gives an empty token and a false flag', () => {
  const none = stayAppEmailContext({ stayUrl: STAY, gateUrl: GATE, destination: false });
  assert.deepEqual([none.tokens.stayAppRouteUrl, none.flags.hasStayAppRoute], ['', false]);
  const gateOnly = stayAppEmailContext({ stayUrl: '', gateUrl: GATE, destination: true });
  assert.deepEqual([gateOnly.tokens.stayAppRouteUrl, gateOnly.flags.hasStayAppRoute], ['', false]);
  assert.equal(stayAppEmailContext({ stayUrl: STAY, gateUrl: null }).flags.hasStayAppRoute, false, 'destination defaults to none');
});

test('rule 14: declared for the confirmation, J-7 and J-2 scopes like the other stay link variables', () => {
  const token = TOKENS.find((t) => t.name === 'stayAppRouteUrl');
  const flag = FLAGS.find((f) => f.name === 'hasStayAppRoute');
  assert.deepEqual([...token.in], ['confirmation', 'j7', 'j2']);
  assert.deepEqual([...flag.in], ['confirmation', 'j7', 'j2']);
});
