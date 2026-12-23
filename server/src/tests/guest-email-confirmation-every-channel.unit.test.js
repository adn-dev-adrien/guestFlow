// specs/emails/stay-app-from-booking.md rules 4-7 — the confirmation is due on every channel with an address, and the
// amount (`isDirectStay`) is a direct stay's only.
const test = require('node:test');
const assert = require('node:assert/strict');

const { MAIL, planStayMails } = require('../domains/reservations/utils/guestEmailSequence');
const { setDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { CONFIRMATION_BODY, CONFIRMATION_BODY_EN } = require('../domains/emails/utils/guestEmailSequenceTemplates');
const { FLAGS } = require('../domains/emails/utils/templateTokens');

// date-literal-ok: planStayMails compares these dates only with each other, never with today
const STAY = { id: 42, clientId: 1, platform: 'direct', createdAt: '2027-03-02', startDate: '2027-07-10', endDate: '2027-07-17' };
// date-literal-ok: the activation date, compared with the stay's own dates only
const ACTIVATION = '2026-01-01';
const plan = (platform, email = 'camille@example.fr') => Object.fromEntries(
  planStayMails({ reservation: { ...STAY, platform }, client: { id: 1, email }, startDate: ACTIVATION }).map((e) => [e.stableKey, e]),
);
const flagsOf = (platform) => buildContext({ reservation: { id: 1, platform }, client: null, property: null, settings: {} });

test.after(() => setDirectChannels([]));

test('rule 4: a Booking stay with an address is due its confirmation on its creation day', () => {
  const entry = plan('Booking')[MAIL.CONFIRMATION];
  assert.equal(entry.blocked, null);
  assert.equal(entry.sendDate, STAY.createdAt);
});

test('rule 4: an Airbnb stay has no address, so no confirmation', () => {
  assert.equal(plan('Airbnb', '')[MAIL.CONFIRMATION].blocked, 'noEmail');
});

test('rule 7: isDirectStay is true for direct and « vente directe » platforms, false otherwise', () => {
  flagsOf('direct'); // the first context loads the database, which re-reads the platforms' flags
  setDirectChannels(['lodgify']);
  assert.ok(FLAGS.some((f) => f.name === 'isDirectStay' && f.label === 'Si vente directe'));
  for (const platform of ['direct', '', 'Lodgify']) assert.equal(flagsOf(platform).flags.isDirectStay, true, platform);
  for (const platform of ['Booking', 'Airbnb', 'GitesDeFrance']) assert.equal(flagsOf(platform).flags.isDirectStay, false, platform);
});

test('rule 7: the seeded confirmation shows the amount to a direct stay and hides it from a platform stay', () => {
  for (const [body, label] of [[CONFIRMATION_BODY, 'Montant du séjour'], [CONFIRMATION_BODY_EN, 'Stay amount']]) {
    const render = (platform) => {
      const ctx = flagsOf(platform);
      ctx.vars.finalPrice = '480 €';
      return renderTemplate({ subject: '', body }, ctx).body;
    };
    assert.match(render('direct'), new RegExp(`${label} : 480 €|${label}: 480 €`));
    assert.ok(!render('Booking').includes(label), label);
    assert.ok(!/\n\n\n/.test(render('Booking')), 'no blank line left behind');
  }
});

// specs/emails/stay-app-from-booking.md rule 8 — the guest app's link and flags are offered in the confirmation.
test('rule 8: stayAppUrl and hasStayApp are offered in the confirmation section', () => {
  const { TOKENS, FLAGS: APP_FLAGS } = require('../plugins/guest-app/emailContext');
  assert.ok(TOKENS.find((t) => t.name === 'stayAppUrl').in.includes('confirmation'));
  assert.ok(APP_FLAGS.find((f) => f.name === 'hasStayApp').in.includes('confirmation'));
});
