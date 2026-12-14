// specs/emails/guest-email-texts-made-simple.md rule 58 and specs/emails/session-confirmation-warm-and-calendar.md rule 9 (loop 2 round 2, emails-c1) — a multi-line address is said on ONE line by one
// helper (`oneLineAddress`): each line trimmed, its trailing « , » / « ; » dropped (the operator already typed one), empty lines dropped, joined with « , ». The J-2 mail, the route link,
// the calendar invitation and the two session confirmations of the plugins all read it, so none doubles the comma or ends on one.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { oneLineAddress } = require('../domains/catalogue/utils/oneLineAddress');
const sequence = require('../domains/emails/utils/guestEmailSequenceTemplates');
const { buildStayContent } = require('../domains/emails/utils/stayContentContext');
const { renderTemplate } = require('../domains/emails/utils/emailTemplateRenderer');
const { buildSessionInvitation } = require('../domains/reservations/utils/sessionInvitation');
const { houseVars } = require('../domains/emails/utils/outsideMailTemplates');

const { sessionFacts } = optionalPlugin(() => require('../plugins/hourly-resources/sessionFacts'));
const { useFacts } = optionalPlugin(() => require('../plugins/gift-vouchers/useFacts'));

const TYPED = '1 chemin du Lac,\r\n20000 Ajaccio\n';
const WANTED = '1 chemin du Lac, 20000 Ajaccio';

test('rule 58 — the helper: trailing comma and semicolon dropped, blank and final lines dropped, CRLF', () => {
  assert.equal(oneLineAddress(TYPED), WANTED);
  assert.equal(oneLineAddress('  a ; \n\n b , \r\n'), 'a, b');
  assert.equal(oneLineAddress(',\n'), '');
  assert.equal(oneLineAddress(null), '');
});

test('rule 58 — J-2: no doubled comma in the « Adresse » line nor in the map query', () => {
  const content = buildStayContent({
    reservation: { startDate: '2099-01-10', endDate: '2099-01-12' }, client: {}, property: { name: 'La Granja' }, settings: { companyAddress: TYPED }, facts: { arrival: {} }, lang: 'fr',
  });
  const text = renderTemplate({ subject: '', body: sequence.J2_BODY }, { vars: content.vars, flags: content.flags }).body;
  assert.match(text, /1 chemin du Lac, 20000 Ajaccio/);
  assert.doesNotMatch(text, /,,/);
  assert.doesNotMatch(text, /%2C%2C/i);
});

test('rule 58 — the route link of the outside mails carries the folded address', () => {
  assert.match(houseVars({ companyAddress: TYPED }).vars.routeUrl, /query=1%20chemin%20du%20Lac%2C%2020000%20Ajaccio$/);
});

test('rule 9 — the ICS LOCATION folds the address the same way', () => {
  const ics = buildSessionInvitation({
    lang: 'fr', now: new Date('2026-12-07T14:00:00Z'), settings: { companyName: 'Domaine', companyAddress: TYPED }, // date-literal-ok: `now` is an injected input
    invitation: { uid: 'u', date: '2026-12-12', start: '18:00', end: '20:00', attendee: { name: 'A', email: 'a@exemple.fr' }, summaryName: 'Bain' }, // date-literal-ok:
    facts: { sessionStartLabel: '18 h', sessionEndLabel: '20 h' },
  });
  const lines = ics.content.replace(/\r\n /g, '').split('\r\n');
  assert.ok(lines.includes('LOCATION:1 chemin du Lac\\, 20000 Ajaccio'), lines.filter((l) => /LOCATION/.test(l)).join('|'));
});

test('rule 9 — « Confirmation de séance » prints the folded address', { skip: skipWithout(['hourly-resources']) }, () => {
  const { vars, flags } = sessionFacts({
    companyName: 'Domaine', address: TYPED, resourceName: 'Bain', date: '2099-01-10', start: '18 h', end: '20 h', people: 2, parts: [], extras: [], dueCents: 0,
  });
  assert.equal(vars.companyAddress, WANTED);
  assert.equal(flags.hasCompanyAddress, true);
  assert.equal(sessionFacts({
    companyName: 'D', address: ',\n', resourceName: 'B', date: '2099-01-10', start: '18 h', end: '20 h', people: 2, parts: [], extras: [], dueCents: 0,
  }).flags.hasCompanyAddress, false, 'an address with nothing but separators is no address');
});

test('rule 9 — « Confirmation Mon bain » prints the folded address', { skip: skipWithout(['gift-vouchers']) }, () => {
  const { vars } = useFacts({
    companyName: 'Domaine', address: TYPED, title: 'Bon', resourceName: 'Bain', date: '2099-01-10', start: '18 h', end: '20 h', people: 2, view: { gifts: [], extras: [], included: [] }, dueCents: 0, number: 'BN-1',
  });
  assert.equal(vars.companyAddress, WANTED);
});
