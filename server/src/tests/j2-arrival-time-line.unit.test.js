// specs/guest-app/guest-app-arrival-time.md rules 27-30 — the J-2 line: the app's sentence when the stay has a link of the app, the reply sentence otherwise; both editable
// paragraphs, the shipped defaults carry them.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const sequence = require('../domains/emails/utils/guestEmailSequenceTemplates');
const { buildStayContent } = require('../domains/emails/utils/stayContentContext');
const { renderTemplate } = require('../domains/emails/utils/emailTemplateRenderer');
const { variableOfStayText } = require('../domains/emails/utils/templateTokens');
const { wordingOf } = require('../domains/reservations/utils/stayTextCatalogue');

const render = (body, content) => renderTemplate({ subject: '', body }, { vars: content.vars, flags: content.flags }).body;
const content = (lang, stayAppUrl) => buildStayContent({
  reservation: { startDate: '2099-01-10', endDate: '2099-01-12' }, client: {}, property: { name: 'La Granja' }, lang, stayAppUrl,
});

test('with a stay link of the app, the line asks for the hour in the app; the link is the app’s own', () => {
  const fr = render(sequence.J2_BODY, content('fr', 'https://sejour.example.test/s/abc'));
  assert.match(fr, /- Indiquez-nous votre heure d'arrivée dans l'application : https:\/\/sejour\.example\.test\/s\/abc\n/);
  assert.doesNotMatch(fr, /Un simple mot en réponse/);
  const en = render(sequence.J2_BODY_EN, content('en', 'https://sejour.example.test/s/abc'));
  assert.match(en, /- Please tell us your arrival time in the app: https:\/\/sejour\.example\.test\/s\/abc\n/);
});

test('without the app (off, lodging off, no stay link) the current reply sentence stays, on its own line', () => {
  const fr = render(sequence.J2_BODY, content('fr', ''));
  assert.match(fr, /\n- Pouvez-vous nous dire vers quelle heure vous pensez arriver \? Un simple mot en réponse à ce mail suffit\.\n/);
  assert.doesNotMatch(fr, /dans l'application/);
  assert.match(render(sequence.J2_BODY_EN, content('en', '')), /- Could you tell us roughly when you expect to arrive\? A simple reply to this email is enough\.\n/);
});

test('both sentences are paragraphs of the texts page, each reaching the mail through its own variable', () => {
  assert.equal(variableOfStayText('arrivalTimeParagraph'), 'arrivalTimeParagraph');
  assert.equal(variableOfStayText('arrivalTimeAppParagraph'), 'arrivalTimeAppParagraph');
  assert.match(wordingOf('arrivalTimeAppParagraph', 'fr', null), /\{\{stayAppUrl\}\}/);
  const edited = { global: { arrivalTimeAppParagraph: { fr: '- Dites-nous quand vous arrivez : {{stayAppUrl}}', en: null } } };
  const custom = buildStayContent({
    reservation: {}, client: {}, property: {}, lang: 'fr', stayAppUrl: 'https://x.test/s', facts: { texts: edited },
  });
  assert.equal(custom.vars.arrivalTimeAppParagraph, '- Dites-nous quand vous arrivez : https://x.test/s');
});

const BLOCK = '{{#if hasArrivalTimeAppParagraph}}{{arrivalTimeAppParagraph}}{{/if}}{{#if hasArrivalTimeParagraph}}{{arrivalTimeParagraph}}{{/if}}';
const FORMER_FR = '- Pouvez-vous nous dire vers quelle heure vous pensez arriver ? Un simple mot en réponse à ce mail suffit.';
const FORMER_EN = '- Could you tell us roughly when you expect to arrive? A simple reply to this email is enough.';

test('the shipped J-2 defaults carry the block where the former sentence was', () => {
  assert.ok(sequence.J2_BODY.includes(BLOCK) && sequence.J2_BODY_EN.includes(BLOCK));
  assert.ok(!sequence.J2_BODY.includes(FORMER_FR) && !sequence.J2_BODY_EN.includes(FORMER_EN));
});

test('the e-mail context hands the app’s own link only: the gate key’s link of a stay without the app keeps the reply sentence', () => {
  const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
  const ctx = (pluginContext) => buildContext({
    reservation: { id: 1, startDate: '2099-01-10', endDate: '2099-01-12' }, client: { firstName: 'Claire' }, property: { name: 'La Granja' }, settings: {}, lang: 'fr', pluginContext,
  });
  const own = ctx({ tokens: { stayAppUrl: 'https://sejour.example.test/s/abc' }, flags: { hasStayApp: true } });
  assert.equal(own.flags.hasArrivalTimeAppParagraph, true);
  assert.match(own.vars.arrivalTimeAppParagraph, /https:\/\/sejour\.example\.test\/s\/abc$/);
  const gateOnly = ctx({ tokens: { stayAppUrl: 'https://portail.example.test/key' }, flags: { hasStayApp: false } });
  assert.deepEqual([gateOnly.flags.hasArrivalTimeAppParagraph, gateOnly.flags.hasArrivalTimeParagraph], [false, true]);
  assert.equal(ctx(null).flags.hasArrivalTimeParagraph, true);
});
