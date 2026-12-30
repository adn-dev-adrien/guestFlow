// specs/platforms/airbnb-scheduled-messages.md rules 6-8 — a stored template rendered as the message a platform sends itself:
// property variables filled, guest and stay variables turned into the platform's markers, the rest left out and listed.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PATH = ':memory:';
const f = require('./reservationSaveFixture');
const { renderPlatformMessage } = require('../domains/emails/utils/platformMessageRender');
const { renderForListing } = require('../domains/emails/utils/platformListingMail');

const MARKERS = { clientFirstName: '[Prénom du voyageur]', arrivalDateLabel: "[Date d'arrivée]", reservationNumber: '[Code de confirmation]' };
const TEMPLATE = {
  subject: 'Votre séjour {{propertyWithArticle}}',
  body: [
    'Bonjour {{clientFirstName}},',
    '{{#if hasReservationNumber}}- N° : {{reservationNumber}}',
    '{{/if}}- Arrivée : {{arrivalDateLabel}}',
    '- Montant du séjour : {{finalPrice}}',
    '{{#if hasKidsParagraph}}{{kidsParagraph}}{{/if}}',
    '{{#if hasStayApp}}Votre appli : {{stayAppUrl}}{{/if}}',
    'Appelez le {{companyPhone}}.',
  ].join('\n'),
};
const context = {
  vars: {
    propertyWithArticle: 'au Gîte', clientFirstName: 'Marie', arrivalDateLabel: 'lundi 5 mai', reservationNumber: 'R-1', finalPrice: '420 €', kidsParagraph: 'Les enfants…', stayAppUrl: '', companyPhone: '0102030405',
  },
  flags: { hasReservationNumber: true, hasKidsParagraph: true, hasStayApp: false },
};

test('rule 6: guest and stay variables become markers, the subject is the first line, property variables keep their value', () => {
  const { text } = renderPlatformMessage({ template: TEMPLATE, ...context, markers: MARKERS });
  assert.equal(text.split('\n')[0], 'Votre séjour au Gîte');
  assert.match(text, /^Bonjour \[Prénom du voyageur\],$/m);
  assert.match(text, /^- N° : \[Code de confirmation\]$/m);
  assert.match(text, /^- Arrivée : \[Date d'arrivée\]$/m);
  assert.match(text, /Appelez le 0102030405\./);
  assert.doesNotMatch(text, /Marie|lundi 5 mai|R-1/);
});

test('rule 7: a name with no shortcode renders empty and is listed by its French label; its empty bullet goes', () => {
  const { text, leftOut } = renderPlatformMessage({ template: TEMPLATE, ...context, markers: MARKERS, extraTokens: { stayAppUrl: '' }, extraFlags: { hasStayApp: false } });
  assert.doesNotMatch(text, /420|Montant du séjour|Les enfants/);
  assert.deepEqual(leftOut, ['Montant du séjour', 'Paragraphe enfants']);
});

test('rule 6: {{stayAppUrl}} and hasStayApp come from the caller, both ways', () => {
  const on = renderPlatformMessage({
    template: TEMPLATE, ...context, markers: MARKERS, extraTokens: { stayAppUrl: 'https://app.example.com/a/[Code de confirmation]' }, extraFlags: { hasStayApp: true },
  });
  assert.match(on.text, /Votre appli : https:\/\/app\.example\.com\/a\/\[Code de confirmation\]/);
  const off = renderPlatformMessage({ template: TEMPLATE, ...context, markers: MARKERS });
  assert.doesNotMatch(off.text, /Votre appli/);
});

test('a subject built on a left-out name is not the first line (no « À , au Gîte »)', () => {
  const { text } = renderPlatformMessage({
    template: { subject: 'À {{arrivalWeekday}}, {{propertyWithArticle}}', body: 'Bonjour.' }, vars: { arrivalWeekday: 'lundi', propertyWithArticle: 'au Gîte' }, flags: {}, markers: {},
  });
  assert.equal(text, 'Bonjour.');
});

test('the property’s real context: the stored J-7 template of a seeded property, markers in, stay figures out, link on or off', () => {
  f.seed();
  const args = {
    stableKey: 'reservation_confirmation', propertyId: 1, database: f.db, markers: { ...MARKERS, guestCount: '[Nombre de voyageurs]' },
  };
  const off = renderForListing(args);
  assert.equal(off.ok, true);
  assert.equal(off.text.split('\n')[0], 'Votre séjour au Gîte est confirmé');
  assert.match(off.text, /Voyageurs : \[Nombre de voyageurs\]/);
  assert.doesNotMatch(off.text, /\{\{|undefined/);
  assert.ok(off.leftOut.includes('Montant du séjour, taxe de séjour incluse'));
  const seven = renderForListing({ ...args, stableKey: 'arrival_reminder_7d' });
  assert.match(seven.text, /^Plus qu'une semaine avant votre séjour au Gîte\n\nBonjour \[Prénom du voyageur\],/);
  assert.deepEqual(renderForListing({ ...args, stableKey: 'nope' }), { ok: false, reason: 'NO_TEMPLATE' });
  assert.deepEqual(renderForListing({ ...args, propertyId: 999 }), { ok: false, reason: 'NO_PROPERTY' });
});

test('rule 6: a kept property paragraph keeps its own condition (hasTravelLight), not a derived name', () => {
  const { text, leftOut } = renderPlatformMessage({
    template: { subject: 'S', body: '{{#if hasTravelLight}}{{travelLightParagraph}}{{/if}}\n{{#if hasLocalProducts}}{{localProductsParagraph}}{{/if}}' },
    vars: { travelLightParagraph: 'Venez léger.', localProductsParagraph: 'Produits du coin.' },
    flags: { hasTravelLight: true, hasLocalProducts: true },
  });
  assert.match(text, /Venez léger\./);
  assert.match(text, /Produits du coin\./);
  assert.deepEqual(leftOut, []);
});

test('rule 7: a condition no shortcode answers drops its block and is listed too', () => {
  const { text, leftOut } = renderPlatformMessage({
    template: { subject: 'S', body: 'Bonjour.{{#if isLastMinute}} Vous arrivez bientôt !{{/if}}' }, vars: {}, flags: { isLastMinute: true },
  });
  assert.doesNotMatch(text, /bientôt/);
  assert.equal(leftOut.length, 1);
});

test('rule 6: the seeded J-2 carries the in-app arrival paragraph with the code link when the stay app is on', () => {
  f.seed();
  const link = 'https://app.example.com/a/[Code de confirmation]';
  const two = renderForListing({
    stableKey: 'arrival_reminder_1d', propertyId: 1, database: f.db, markers: MARKERS, extraTokens: { stayAppUrl: link }, extraFlags: { hasStayApp: true },
  });
  assert.equal(two.ok, true);
  assert.ok(two.text.includes(link), two.text);
  const off = renderForListing({ stableKey: 'arrival_reminder_1d', propertyId: 1, database: f.db, markers: MARKERS });
  assert.ok(!off.text.includes('/a/'));
});
