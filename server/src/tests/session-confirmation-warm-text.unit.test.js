// specs/emails/session-confirmation-warm-and-calendar.md rules 1-6 — the two session confirmations read warm: first name, a welcoming sentence, a short recap with no price per line,
// « Votre arrivée », what to bring adapted to what the visitor took, the CGV link, « Une question ? », the signature. Rendered from the facts the plugins hand over and the SHIPPED templates.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['gift-vouchers', 'hourly-resources'])) return;

const { renderLikeCore } = require('./outsideMailFixtures');
const { sessionFacts } = require('../plugins/hourly-resources/sessionFacts');
const { useFacts } = require('../plugins/gift-vouchers/useFacts');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const facts = require('../domains/emails/utils/sessionMailFacts');

const OPTIONS = {
  7: { id: 7, title: 'Peignoir', countsAsBathroomLinen: 0, towelLargePerPerson: 0, towelMediumPerPerson: 0, towelSmallPerPerson: 0 },
  9: { id: 9, title: 'Serviette de bain', countsAsBathroomLinen: 1, towelLargePerPerson: 1, towelMediumPerPerson: 0, towelSmallPerPerson: 0 },
  11: { id: 11, title: 'Boisson chaude', countsAsBathroomLinen: 0, towelLargePerPerson: 0, towelMediumPerPerson: 0, towelSmallPerPerson: 0 },
  // A towel the catalogue names « Linge » — the wording says nothing, the per-person count does.
  12: { id: 12, title: 'Linge de bain', countsAsBathroomLinen: 1, towelLargePerPerson: 0, towelMediumPerPerson: 2, towelSmallPerPerson: 0 },
  // A word that looks like a towel, counting none: never read as one.
  13: { id: 13, title: 'Serviette brodée à offrir', countsAsBathroomLinen: 0, towelLargePerPerson: 0, towelMediumPerPerson: 0, towelSmallPerPerson: 0 },
  // Review 2026-12-07: every option carries the schema's towel counts (1/0/1); a drink is no towel unless counted as bathroom linen.
  14: { id: 14, title: 'Champagne - bouteille 75cl', countsAsBathroomLinen: 0, towelLargePerPerson: 1, towelMediumPerPerson: 0, towelSmallPerPerson: 1 },
};
const db = { prepare: () => ({ get: (id) => OPTIONS[id] || null }) };
const withRobes = { id: 1, name: 'Bain nordique', equipmentArticleRef: 'option:7' };
const noEquipment = { id: 1, name: 'Bain nordique', equipmentArticleRef: null };
const EN_NAMES = { optionTitle: (id, french) => ({ 7: 'Bathrobe', 9: 'Bath towel' }[id] || french) };

const HOUSE = {
  companyName: 'Domaine Solio',
  companyPhone: '06 15 73 93 37',
  companyEmail: 'contact@domainesolio.com',
  companyAddress: '215 Côte de Japperenard\n07290 Satillieu',
  companyPosition: '45.1615892, 4.6299588',
  publicSiteOrigin: 'https://domainesolio.com',
};

const SITE = {
  companyName: 'Domaine Solio', address: HOUSE.companyAddress, resourceName: 'Bain nordique', date: '2026-12-12', start: '18:00', end: '20:00', people: 4, parts: [{ label: '18:00 – 20:00 · soirée', cents: 6000 }], extras: [], dueCents: 8000, resource: withRobes, db, firstName: 'Camille', termsVersion: 3, // date-literal-ok: a text built from the day it is given
};
const site = (over = {}, lang = 'fr', settings = HOUSE) => {
  const built = sessionFacts({
    lang, money: (cents) => `€${cents / 100}`, ...SITE, ...over, names: lang === 'en' ? EN_NAMES : null,
  });
  return renderLikeCore({ stableKey: 'session_booking_confirmation', lang, vars: built.vars, flags: built.flags }, { settings });
};

const VIEW = { included: [{ articleRef: 'resource:1', label: 'Bain nordique · 2 h', qty: 1 }], supplement: null, gifts: [], extras: [] };
const USE = {
  companyName: 'Domaine Solio', address: HOUSE.companyAddress, title: 'Bain nordique pour deux', resourceName: 'Bain nordique', date: '2026-12-12', start: '18:30', end: '20:30', people: 2, view: VIEW, dueCents: 0, number: 'BC-2026-0142', resource: withRobes, db, firstName: 'Léa', termsVersion: 3, // date-literal-ok: a text built from the day it is given
};
const voucher = (over = {}, lang = 'fr', settings = HOUSE) => {
  const built = useFacts({
    lang, money: (cents) => `€${cents / 100}`, ...USE, ...over, names: lang === 'en' ? EN_NAMES : null,
  });
  return renderLikeCore({ stableKey: 'voucher_use_confirmation', lang, vars: built.vars, flags: built.flags }, { settings });
};

const towelLine = { articleRef: 'option:9', label: 'Serviette de bain', qty: 4, cents: 1200 };

test('rule 1 — the subject names the resource and the day, from the catalogue, FR and EN', () => {
  assert.equal(site().subject, 'Votre bain nordique du samedi 12 décembre');
  assert.equal(site({ resourceName: 'Nordic bath' }, 'en').subject, 'Your nordic bath on Saturday 12 December');
  assert.equal(voucher().subject, 'Votre bain nordique du samedi 12 décembre');
  assert.equal(site({ resourceName: 'Sauna finlandais' }).subject, 'Votre sauna finlandais du samedi 12 décembre', 'no activity is written in the code');
});

test('rules 2, 4 — the warm body: first name, welcome, a recap without any price per line, arrival, bag, CGV, question, signature', () => {
  const { text } = site();
  assert.match(text, /^Bonjour Camille,\n\nMerci pour votre réservation\. Votre bain nordique est réservé : nous vous attendons le samedi 12 décembre, de 18 h à 20 h\./);
  assert.match(text, /Votre séance :\n- Date : samedi 12 décembre 2026\n- Horaire : de 18 h à 20 h\n- Personnes : 4 personnes\n- Compris : 4 peignoirs\n- Réglé en ligne : 80,00 €\n/);
  assert.match(text, /Votre arrivée\n- Adresse : 215 Côte de Japperenard, 07290 Satillieu\n- Itinéraire : https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=45\.1615892,4\.6299588&travelmode=driving\n- Arrivez une dizaine de minutes avant 18 h, le temps de vous installer\./);
  assert.match(text, /L'invitation jointe ajoute la séance à votre agenda en un clic\./);
  assert.match(text, /Vous retrouverez à tout moment les conditions générales de votre réservation ici : https:\/\/domainesolio\.com\/cgv\/\?activity=resource&v=3\n/);
  assert.match(text, /Une question ou un imprévu \? Répondez simplement à ce mail, ou appelez-nous au 06 15 73 93 37\.\n\nÀ très bientôt,\nDomaine Solio$/);
  assert.doesNotMatch(text, /Payé en ligne|accepté les conditions|À bientôt chez|Bain nordique : \d/, 'the former lines are gone');
  assert.doesNotMatch(text, /\{\{|\}\}/);
});

test('rule 3 — bathrobes provided (the resource has a per-person article), none taken: the visitor brings a swimsuit and a towel, robes wait', () => {
  const { text } = site();
  assert.match(text, /- Dans votre sac : un maillot de bain et une serviette\. Peignoirs et chaussures vous attendront sur place\./);
});

test('rule 3 — towels taken as an add-on: never asked in the bag, listed in « Compris » with the bathrobes', () => {
  const { text } = site({ extras: [towelLine] });
  assert.match(text, /- Compris : 4 peignoirs, 4 serviettes de bain\n/);
  assert.match(text, /- Dans votre sac : un maillot de bain\. Peignoirs, serviettes et chaussures vous attendront sur place\./);
  assert.doesNotMatch(text, /un maillot de bain et une serviette/);
});

test('rule 3 — a towel is told by the catalogue\'s per-person count, never by the word: « Linge de bain » is one, « Serviette brodée » is not', () => {
  assert.match(site({ extras: [{ articleRef: 'option:12', label: 'Linge de bain', qty: 2, cents: 600 }] }).text, /- Dans votre sac : un maillot de bain\. Peignoirs, serviettes et chaussures vous attendront/);
  assert.match(site({ extras: [{ articleRef: 'option:13', label: 'Serviette brodée à offrir', qty: 1, cents: 600 }] }).text, /- Dans votre sac : un maillot de bain et une serviette\. Peignoirs et chaussures/);
});

test('rule 3 — no equipment and no towel taken: swimsuit and towel, no « Compris » line, no sentence about what waits', () => {
  const { text } = site({ resource: noEquipment });
  assert.match(text, /- Dans votre sac : un maillot de bain et une serviette\. Les chaussures vous attendront sur place\.\n/);
  assert.doesNotMatch(text, /Compris/);
});

test('rule 3 — towels only (no equipment): « Serviettes et chaussures vous attendront sur place » ; other add-ons join « Compris » by label and quantity', () => {
  const { text } = site({ resource: noEquipment, extras: [{ articleRef: 'option:9', label: 'Serviette de bain', qty: 1, cents: 300 }, { articleRef: 'option:11', label: 'Boisson chaude', qty: 2, cents: 600 }] });
  assert.match(text, /- Compris : 1 serviette de bain, 2 × Boisson chaude\n/);
  assert.match(text, /- Dans votre sac : un maillot de bain\. Serviettes et chaussures vous attendront sur place\./);
});

test('edge — one person: « 1 personne », « 1 peignoir »', () => {
  const { text } = site({ people: 1 });
  assert.match(text, /- Personnes : 1 personne\n- Compris : 1 peignoir\n/);
});

test('rule 5 — the extra-person equipment line and the session line are never « compris »', () => {
  const { text } = site({ extras: [{ kind: 'equipment', articleRef: 'option:7', label: 'Personne supplémentaire', qty: 2, cents: 600 }] });
  assert.match(text, /- Compris : 4 peignoirs\n/);
});

test('edge — no first name: « Bonjour, »', () => {
  assert.match(site({ firstName: '' }).text, /^Bonjour,\n/);
  assert.match(voucher({ firstName: '   ' }).text, /^Bonjour,\n/);
});

test('rule 5 — no CGV published for the accepted version: the sentence and its blank line are left out; no phone: no « ou appelez-nous »', () => {
  const noTerms = site({ termsVersion: null }, 'fr', { ...HOUSE, companyPhone: '' }).text;
  assert.doesNotMatch(noTerms, /conditions générales/);
  assert.match(noTerms, /L'invitation jointe[^\n]*\n\nUne question ou un imprévu \? Répondez simplement à ce mail\.\n\nÀ très bientôt,/);
  const noSite = site({}, 'fr', { ...HOUSE, publicSiteOrigin: '' }).text;
  assert.doesNotMatch(noSite, /conditions générales/);
});

test('rule 6 — the route goes to the GPS position when set, else to the address\'s map link; no address and no position: no address and no route line', () => {
  assert.match(site().text, /destination=45\.1615892,4\.6299588/);
  const byAddress = site({}, 'fr', { ...HOUSE, companyPosition: '' }).text;
  assert.match(byAddress, /- Itinéraire : https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=215%20C%C3%B4te%20de%20Japperenard%2C%2007290%20Satillieu\n/);
  const none = site({ address: '' }, 'fr', { ...HOUSE, companyAddress: '', companyPosition: '' }).text;
  assert.doesNotMatch(none, /Adresse :|Itinéraire :/);
  assert.match(none, /Votre arrivée\n- Arrivez une dizaine de minutes avant 18 h/);
});

test('edge — a session at 18:30 reads « 18 h 30 », in English « 6:30 pm »', () => {
  assert.match(site({ start: '18:30', end: '20:30' }).text, /de 18 h 30 à 20 h 30\./);
  assert.match(site({ start: '18:30', end: '20:30', resourceName: 'Nordic bath' }, 'en').text, /from 6:30 pm to 8:30 pm\./);
});

test('rules 1-3, 5 — the English side: hello, welcome, recap, arrival, bag, signature; amounts as €80.00; the catalogue\'s English article names', () => {
  const { text } = site({ resourceName: 'Nordic bath', extras: [{ articleRef: 'option:9', label: 'Bath towel', qty: 4, cents: 1200 }] }, 'en');
  assert.match(text, /^Hello Camille,\n\nThank you for your booking\. Your nordic bath is booked: we look forward to seeing you on Saturday 12 December, from 6 pm to 8 pm\. All that will be left is to slip into the hot water\./);
  assert.match(text, /Your session:\n- Date: Saturday 12 December 2026\n- Time: 6 pm to 8 pm\n- Guests: 4 people\n- Included: 4 bathrobes, 4 bath towels\n- Paid online: €80\.00\n/);
  assert.match(text, /Your arrival\n- Address: 215 Côte de Japperenard, 07290 Satillieu\n- Directions: https:\/\//);
  assert.match(text, /- In your bag: a swimsuit\. Bathrobes, towels and shoes will be waiting for you\./);
  assert.match(text, /You can find the terms and conditions of your booking here at any time: https:\/\/domainesolio\.com\/cgv\/\?activity=resource&v=3/);
  assert.match(text, /A question or something unexpected\? Simply reply to this email, or call us on 06 15 73 93 37\.\n\nSee you very soon,\nDomaine Solio$/);
});

test('rule 2 — « Mon bain »: booked with the gift voucher, « Réglé par : bon cadeau n° … », the use\'s first name, 18:30', () => {
  const { text } = voucher();
  assert.match(text, /^Bonjour Léa,\n\nMerci pour votre réservation\. Votre bain nordique est réservé avec votre bon cadeau : nous vous attendons le samedi 12 décembre, de 18 h 30 à 20 h 30\./);
  assert.match(text, /- Personnes : 2 personnes\n- Compris : 2 peignoirs\n- Réglé par : bon cadeau n° BC-2026-0142\n/);
  assert.doesNotMatch(text, /Réglé en ligne/);
  assert.match(text, /- Dans votre sac : un maillot de bain et une serviette\. Peignoirs et chaussures vous attendront sur place\./);
});

test('rule 3 — « Mon bain »: the towels the voucher includes are provided, the offered drink joins « Compris »', () => {
  const view = {
    ...VIEW,
    included: [...VIEW.included, { articleRef: 'option:9', label: 'Serviette de bain', qty: 2 }],
    gifts: [{ label: 'Boisson offerte' }],
  };
  const { text } = voucher({ view });
  assert.match(text, /- Compris : 2 peignoirs, 2 serviettes de bain, une boisson offerte\n/);
  assert.match(text, /un maillot de bain\. Peignoirs, serviettes et chaussures vous attendront sur place\./);
});

test('rule 2 — « Mon bain » with no party stated: no « Personnes » line, nothing invented', () => {
  const { text } = voucher({ people: null });
  assert.doesNotMatch(text, /Personnes/);
  assert.match(text, /- Compris : peignoirs\n/);
});

test('rule 3 — « Mon bain » in English: the voucher sentence and the English article name', () => {
  const { text } = voucher({ resourceName: 'Nordic bath' }, 'en');
  assert.match(text, /Your nordic bath is booked with your gift voucher: we look forward/);
  assert.match(text, /- Included: 2 bathrobes\n- Paid with: gift voucher no\. BC-2026-0142\n/);
});

test('rule 5 — the former variables stay supplied, so a reworded template keeps rendering', () => {
  const built = sessionFacts({ lang: 'fr', ...SITE });
  for (const name of ['sessionDate', 'sessionWhen', 'sessionRecap', 'sessionPeople', 'companyAddress']) assert.ok(built.vars[name], name);
  assert.equal(built.flags.hasCompanyAddress, true);
  const use = useFacts({ lang: 'fr', ...USE });
  for (const name of ['sessionDate', 'sessionWhen', 'sessionRecap', 'sessionIncluded', 'voucherTitle']) assert.ok(use.vars[name], name);
  assert.equal(use.flags.hasSessionPeople, true);
});

test('rule 5 — the shipped defaults only use names the section offers (chips and validator)', () => {
  const tokens = require('../domains/emails/utils/templateTokens');
  for (const key of ['session_booking_confirmation', 'voucher_use_confirmation']) {
    const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === key);
    for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) {
      assert.equal(tokens.tokenError(field, shipped[field], tokens.templateAllowed(key)), null, `${key}.${field}`);
    }
  }
});

test('helpers — day, date, clock and money labels in both languages', () => {
  assert.equal(facts.dayLabel('2026-12-12', 'fr'), 'samedi 12 décembre'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  assert.equal(facts.dayLabel('2026-12-12', 'en'), 'Saturday 12 December'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  assert.equal(facts.dateLong('2026-12-12', 'fr'), 'samedi 12 décembre 2026'); // date-literal-ok: a pure input — `now` is injected, the day only formatted
  assert.equal(facts.clockLabel('18:00', 'fr'), '18 h');
  assert.equal(facts.clockLabel('18:30', 'en'), '6:30 pm');
  assert.equal(facts.moneyText(8000, 'fr'), '80,00 €');
  assert.equal(facts.moneyText(8000, 'en'), '€80.00');
  assert.equal(facts.pluralOf('Serviette de bain', 'fr'), 'serviettes de bain');
});

test('rule 3 (shoes, 2026-12-07) — the shoes are always provided: one sentence, four cases, FR and EN, never in « Compris »', () => {
  const cases = [
    { over: {}, fr: 'Peignoirs et chaussures vous attendront sur place.', en: 'Bathrobes and shoes will be waiting for you.' },
    { over: { extras: [towelLine] }, fr: 'Peignoirs, serviettes et chaussures vous attendront sur place.', en: 'Bathrobes, towels and shoes will be waiting for you.' },
    { over: { resource: noEquipment, extras: [towelLine] }, fr: 'Serviettes et chaussures vous attendront sur place.', en: 'Towels and shoes will be waiting for you.' },
    { over: { resource: noEquipment }, fr: 'Les chaussures vous attendront sur place.', en: 'Shoes will be waiting for you.' },
  ];
  for (const { over, fr, en } of cases) {
    const viewOver = (extra) => ({ ...extra, view: { ...VIEW, included: [...VIEW.included, ...(extra.extras || [])] } });
    for (const render of [site, (extra, lang) => voucher(viewOver(extra), lang)]) {
      const text = render(over).text;
      assert.equal(text.split('attendront sur place').length - 1, 1, 'exactly one sentence');
      assert.ok(text.includes(fr), fr);
      assert.doesNotMatch(text, /chaussures[^\n]*\n- /, 'not a recap line');
      const english = render({ ...over, resourceName: 'Nordic bath' }, 'en').text;
      assert.ok(english.includes(en), en);
      assert.equal(english.split('will be waiting for you').length - 1, 1);
    }
  }
  assert.doesNotMatch(site().text.split('Votre arrivée')[0], /chaussures/);
});

test('rule 3 (review 2026-12-07) — a drink left at the schema\'s towel counts is no towel: the towel is still asked, the drink listed as « 2 × label »', () => {
  const out = facts.sessionMailFacts({
    lang: 'fr', db, resource: withRobes, resourceName: 'Bain nordique', people: 2, date: '2026-12-12', start: '18:00', end: '20:00', // date-literal-ok: a text built from the day it is given
    lines: [{ articleRef: 'option:14', qty: 2, label: 'Champagne - bouteille 75cl' }],
  });
  assert.equal(out.flags.bringsTowel, true);
  assert.equal(out.vars.sessionProvided, '2 peignoirs, 2 × Champagne - bouteille 75cl');
});

test('rule 5 (review 2026-12-07) — the order\'s first name is printed whole: « Marie Claire » stays « Marie Claire »', () => {
  const out = facts.sessionMailFacts({ lang: 'fr', db, resource: noEquipment, resourceName: 'Bain nordique', people: 1, date: '2026-12-12', start: '18:00', end: '20:00', firstName: ' Marie Claire ' }); // date-literal-ok: a text built from the day it is given
  assert.equal(out.vars.clientFirstName, 'Marie Claire');
});
