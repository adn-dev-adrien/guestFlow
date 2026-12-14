// specs/guest-app/guest-app-come-to-estate.md rules 14-15 — the J-2 route line under the address: the editable paragraph `routeAppParagraph` (FR and EN, link last on its line),
// present only when the plugin hands the route link, with no blank line left when absent; and the e-mail context that carries it.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const sequence = require('../domains/emails/utils/guestEmailSequenceTemplates');
const { buildStayContent } = require('../domains/emails/utils/stayContentContext');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderTemplate } = require('../domains/emails/utils/emailTemplateRenderer');
const { variableOfStayText } = require('../domains/emails/utils/templateTokens');
const { wordingOf } = require('../domains/reservations/utils/stayTextCatalogue');

const ROUTE = 'https://sejour.example.test/s/abc?ouvrir=venir';
const render = (body, content) => renderTemplate({ subject: '', body }, { vars: content.vars, flags: content.flags }).body;
const content = (lang, stayAppRouteUrl, extra = {}) => buildStayContent({
  reservation: { startDate: '2099-01-10', endDate: '2099-01-12' },
  client: {},
  property: { name: 'La Granja' },
  settings: { companyAddress: '1 chemin des Vignes, 07000 Privas' },
  lang,
  stayAppRouteUrl,
  ...extra,
});

test('rule 14: with the route link, the line sits just under the address and ends with the link', () => {
  const fr = render(sequence.J2_BODY, content('fr', ROUTE));
  const lines = fr.split('\n');
  const at = lines.findIndex((l) => l.startsWith('- Pour venir, l\'itinéraire GPS s\'ouvre aussi depuis l\'application de votre séjour : '));
  assert.ok(at > 0, 'the line is there');
  assert.ok(lines[at].endsWith(`: ${ROUTE}`), 'the URL is last on its line');
  assert.match(lines[at - 1], /^  Itinéraire : https:\/\/www\.google\.com\/maps/, 'right under the address block, map link included');
  const en = render(sequence.J2_BODY_EN, content('en', ROUTE));
  assert.match(en, new RegExp(`\\n- To find your way, the GPS route also opens from your stay's app: ${ROUTE.replace(/[.?]/g, '\\$&')}\\n`));
});

test('rule 14: without it the mail is exactly the one it was: no empty line, no trace', () => {
  const fr = render(sequence.J2_BODY, content('fr', ''));
  assert.doesNotMatch(fr, /itinéraire GPS/);
  assert.doesNotMatch(fr, /\n\n- /, 'no blank line before a bullet');
  const lines = fr.split('\n');
  const map = lines.findIndex((l) => /^  Itinéraire : /.test(l));
  assert.ok(lines[map + 1].startsWith('- '), 'the next bullet follows the address block at once');
  assert.doesNotMatch(render(sequence.J2_BODY_EN, content('en', '')), /GPS route/);
});

test('rule 15: the paragraph is an editable text of the J-2 page, reaching the mail through its own variable', () => {
  assert.equal(variableOfStayText('routeAppParagraph'), 'routeAppParagraph');
  assert.match(wordingOf('routeAppParagraph', 'fr', null), /\{\{stayAppRouteUrl\}\}$/);
  assert.match(wordingOf('routeAppParagraph', 'en', null), /\{\{stayAppRouteUrl\}\}$/);
  const edited = { global: { routeAppParagraph: { fr: '- Itinéraire : {{stayAppRouteUrl}}', en: null } } };
  assert.equal(content('fr', ROUTE, { facts: { texts: edited } }).vars.routeAppParagraph, `- Itinéraire : ${ROUTE}`);
  const { CATALOGUE } = require('../domains/reservations/utils/stayTextCatalogue');
  assert.equal(CATALOGUE.find((e) => e.key === 'routeAppParagraph').label, 'Arrivée — itinéraire, dans l\'application');
});

test('rule 14: the e-mail context carries the route link only when the plugin flags it', () => {
  const ctx = (pluginContext) => buildContext({
    reservation: { id: 1, startDate: '2099-01-10', endDate: '2099-01-12' }, client: { firstName: 'Claire' }, property: { name: 'La Granja' }, settings: {}, lang: 'fr', pluginContext,
  });
  const on = ctx({ tokens: { stayAppUrl: 'https://sejour.example.test/s/abc', stayAppRouteUrl: ROUTE }, flags: { hasStayApp: true, hasStayAppRoute: true } });
  assert.equal(on.flags.hasRouteAppParagraph, true);
  assert.ok(on.vars.routeAppParagraph.endsWith(ROUTE));
  const off = ctx({ tokens: { stayAppUrl: 'https://sejour.example.test/s/abc', stayAppRouteUrl: '' }, flags: { hasStayApp: true, hasStayAppRoute: false } });
  assert.equal(off.flags.hasRouteAppParagraph, false);
  assert.equal(ctx(null).flags.hasRouteAppParagraph, false);
});
