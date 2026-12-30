// specs/emails/pre-arrival-app-entries.md rules 2-8 — the J-7 and the confirmation name what the guest enters in the stay app; a stay that entered it is reminded, never asked again.
// Fictitious data.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PATH = ':memory:';
const f = require('./reservationSaveFixture');
const { buildStayContent } = require('../domains/emails/utils/stayContentContext');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderForListing } = require('../domains/emails/utils/platformListingMail');

const iso = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const START = iso(30);
const DEADLINE = iso(27);
const label = (lang) => `${Number(DEADLINE.slice(8))} ${(lang === 'en'
  ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  : ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'])[Number(DEADLINE.slice(5, 7)) - 1]}`;
const URL = 'https://app.example.test/s/abc';
const STAY = { startDate: START, endDate: iso(37), adults: 4, doubleBeds: 2, singleBeds: 0 };
const PROPERTY = { name: 'La Grange', nameArticle: 'à', bedLinenProvided: 1 };
const content = (extra = {}, { reservation = {}, lang = 'fr', facts = {}, property = PROPERTY } = {}) => buildStayContent({
  reservation: { ...STAY, ...reservation }, property, facts, lang, stayAppUrl: URL, ...extra,
});

test('rule 2: to fill — the request, with the last open day, the link and no date of the year', () => {
  const { vars, flags } = content({ bedPlan: { state: 'toFill', deadline: DEADLINE } });
  assert.equal(vars.bedsParagraph, `Qui dort où ? Répartissez vos voyageurs dans les chambres depuis votre application de séjour, avant le ${label('fr')} au soir : nous ferons les lits d'après votre répartition. ${URL}`);
  assert.equal(flags.hasBedsParagraph, true);
  assert.equal(content({ bedPlan: { state: 'toFill', deadline: DEADLINE } }, { lang: 'en' }).vars.bedsParagraph,
    `Who sleeps where? Place your party in the bedrooms from your stay app by the evening of ${label('en')}: we will make up the beds from your plan. ${URL}`);
});

test('rule 2: done — a reminder with the beds as placed, never a request', () => {
  const { vars } = content({ bedPlan: { state: 'done', deadline: DEADLINE } });
  assert.equal(vars.bedsParagraph, `Nous préparerons les lits d'après votre répartition : 2 lits doubles. Vous pouvez encore la modifier dans l'application jusqu'au ${label('fr')} au soir.`);
  assert.doesNotMatch(vars.bedsParagraph, /Qui dort où|https:/);
  assert.equal(content({ bedPlan: { state: 'done', deadline: DEADLINE } }, { lang: 'en' }).vars.bedsParagraph,
    `We will make up the beds from your plan: 2 double beds. You can still change it in the app until the evening of ${label('en')}.`);
});

test('rule 2: no state — today\'s sentence, unchanged', () => {
  assert.equal(content().vars.bedsParagraph, 'Nous préparerons les lits ainsi : 2 lits doubles.');
  assert.equal(content({ bedPlan: { state: '', deadline: '' } }).vars.bedsParagraph, 'Nous préparerons les lits ainsi : 2 lits doubles.');
  assert.equal(content({ bedPlan: { state: 'toFill', deadline: DEADLINE }, stayAppUrl: '' }).vars.bedsParagraph, 'Nous préparerons les lits ainsi : 2 lits doubles.', 'no link of the app: nothing to ask');
});

test('rule 3: the cot offered in the app, with and without a price; otherwise today\'s sentences', () => {
  const reservation = { babies: 1 };
  const priced = { available: [{ id: 1, title: 'Lit bébé', price: 5, autoOptionType: 'baby_bed' }] };
  assert.equal(content({ bedPlan: { cotInApp: true } }, { reservation }).vars.babyParagraph,
    'Pour le plus petit, un lit bébé avec son linge se réserve dans votre application de séjour : de quoi laisser le lit parapluie à la maison.');
  const withPrice = content({ bedPlan: { cotInApp: true } }, { reservation, facts: priced }).vars.babyParagraph;
  assert.match(withPrice, /\(5 € pour le séjour\)/);
  assert.equal(content({ bedPlan: { cotInApp: true } }, { reservation, lang: 'en' }).vars.babyParagraph,
    'For the little one, a baby cot with its linen can be booked in your stay app: you can leave the travel cot at home.');
  assert.equal(content({}, { reservation, facts: priced }).vars.babyParagraph, 'Un lit bébé peut être installé sur demande (5 € pour le séjour).');
});

test('rule 4: the confirmation line only while the plan is to fill', () => {
  const toFill = content({ bedPlan: { state: 'toFill', deadline: DEADLINE } });
  assert.equal(toFill.vars.bedPlanParagraph, `Les couchages (qui dort où) sont à indiquer dans l'application séjour, au plus tard le ${label('fr')}.`);
  assert.equal(toFill.flags.hasBedPlanParagraph, true);
  assert.equal(content({ bedPlan: { state: 'toFill', deadline: DEADLINE } }, { lang: 'en' }).vars.bedPlanParagraph,
    `The sleeping arrangements (who sleeps where) are to be entered in the stay app, by ${label('en')} at the latest.`);
  for (const bedPlan of [{ state: 'done', deadline: DEADLINE }, { state: '' }, {}]) {
    const out = content({ bedPlan });
    assert.deepEqual([out.vars.bedPlanParagraph, out.flags.hasBedPlanParagraph], ['', false]);
  }
});

test('rule 6: a platform message of a property with a plan and linen by default asks without a date; any other keeps left out', () => {
  f.seed();
  f.db.prepare('UPDATE properties SET bedLinenProvided = 1 WHERE id = 1').run();
  const generic = "Qui dort où ? Répartissez vos voyageurs dans les chambres depuis votre application de séjour, au plus tard trois jours avant votre arrivée : nous ferons les lits d'après votre répartition.";
  const args = { propertyId: 1, database: f.db, markers: { clientFirstName: '[Prénom du voyageur]' }, extraTokens: { stayAppUrl: 'https://app.example.test/a/[Code de confirmation]' } };
  const flags = { hasStayApp: true, isDirectStay: false };
  const withPlan = renderForListing({ ...args, stableKey: 'arrival_reminder_7d', extraFlags: { ...flags, hasBedPlanGeneric: true } });
  assert.ok(withPlan.text.includes(generic), withPlan.text);
  assert.ok(!withPlan.leftOut.includes('Paragraphe des lits'));
  const confirmation = renderForListing({ ...args, stableKey: 'reservation_confirmation', extraFlags: { ...flags, hasBedPlanGeneric: true } });
  assert.ok(confirmation.text.includes(generic), confirmation.text);
  assert.ok(!confirmation.leftOut.includes('Couchages à indiquer dans l’application'));
  const without = renderForListing({ ...args, stableKey: 'arrival_reminder_7d', extraFlags: flags });
  assert.ok(!without.text.includes(generic));
  assert.ok(without.leftOut.includes('Paragraphe des lits'));
  f.db.prepare('UPDATE properties SET bedLinenProvided = 0 WHERE id = 1').run();
  const noLinen = renderForListing({ ...args, stableKey: 'arrival_reminder_7d', extraFlags: { ...flags, hasBedPlanGeneric: true } });
  assert.ok(!noLinen.text.includes(generic), 'no linen provided: no bed to make from a plan');
  assert.ok(noLinen.leftOut.includes('Paragraphe des lits'), 'the stay itself has to carry it');
  f.db.prepare('UPDATE properties SET bedLinenProvided = NULL WHERE id = 1').run();
  const byDefault = () => renderForListing({ ...args, stableKey: 'arrival_reminder_7d', extraFlags: { ...flags, hasBedPlanGeneric: true } }).text.includes(generic);
  assert.equal(byDefault(), false, 'no answer and no offered default: nothing');
  f.db.prepare("INSERT INTO options (id, title, priceType, price, autoOptionType) VALUES (59, 'Linge de lit compris', 'per_stay', 0, 'bed_linen')").run();
  f.db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 59, 1)').run();
  assert.equal(byDefault(), true, 'linen left to the offered option default counts as provided, as in the real mails');
});

test('rule 1: the plugin\'s flags and deadline reach the builder; without the plugin the mail reads as before', () => {
  const base = { reservation: { id: 1, ...STAY }, client: {}, property: PROPERTY, lang: 'fr' };
  const on = buildContext({
    ...base, pluginContext: { tokens: { stayAppUrl: URL, bedPlanDeadline: DEADLINE }, flags: { hasStayApp: true, hasBedPlanToFill: true, hasBabyBedInApp: false } },
  });
  assert.match(on.vars.bedsParagraph, new RegExp(`avant le ${label('fr')} au soir`));
  assert.equal(on.flags.hasBedPlanParagraph, true);
  const off = buildContext({ ...base, pluginContext: null });
  assert.equal(off.vars.bedsParagraph, 'Nous préparerons les lits ainsi : 2 lits doubles.');
  assert.equal(off.flags.hasBedPlanParagraph, false);
});

test('rule 5: the J-2 places no bed paragraph, the beds being closed by then', () => {
  const tpl = require('../domains/emails/utils/guestEmailSequenceTemplates');
  for (const body of [tpl.J2_BODY, tpl.J2_BODY_EN]) assert.doesNotMatch(body, /bedsParagraph|bedPlanParagraph/);
});

test('rule 7: the five texts are catalogue entries with both languages, and the J-7 and the confirmation already place their paragraphs', () => {
  const { CATALOGUE } = require('../domains/reservations/utils/stayTextCatalogue');
  const tpl = require('../domains/emails/utils/guestEmailSequenceTemplates');
  for (const key of ['beds.planToFill', 'beds.planDone', 'baby.offerInApp', 'beds.planAnnounce', 'beds.planGeneric']) {
    const entry = CATALOGUE.find((t) => t.key === key);
    assert.ok(entry && entry.fr && entry.en, key);
  }
  for (const body of [tpl.J7_BODY, tpl.J7_BODY_EN]) assert.match(body, /\{\{bedsParagraph\}\}[\s\S]*\{\{babyParagraph\}\}/);
  for (const body of [tpl.CONFIRMATION_BODY, tpl.CONFIRMATION_BODY_EN]) assert.match(body, /\{\{bedPlanParagraph\}\}/);
});
