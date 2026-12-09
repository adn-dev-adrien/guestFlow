// specs/guest-app/guest-app-bath-session-access.md rule 4 — « Envoyer la confirmation » of the operator: « Réglé en ligne » is printed only for what the booking really received online, a booking
// covered by a gift voucher with no live voucher owner gets the session's own confirmation (rule 24: a plugin sends only its own templates), and the mail leaves in the client's language.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { renderLikeCore } = require('../../../tests/outsideMailFixtures');
const { createSessionOrdersModel } = require('../sessionOrdersModel');
const { createPublicSessionService } = require('../publicSessionService');

const bath = fx.newResource({ name: 'Bain nordique', hourlyEveningStart: '20:00', sessionMaxPeople: 8 });
const sent = [];
const service = createPublicSessionService({
  db: fx.db,
  offer: fx.offer,
  orders: createSessionOrdersModel(fx.db, { now: () => fx.NOW }),
  terms: fx.ctx.terms,
  payments: { saleLink: async () => ({ linkId: 1, url: 'https://pay.example.test/1' }), refreshLink: async () => 'open', withdrawLink: async () => 'cancelled' },
  engine: { quote: (request) => fx.standaloneSale.quote(request) },
  suggest: () => [],
  notify: () => {},
  sendTemplate: async (mail) => { sent.push(renderLikeCore(mail)); return { sent: true }; },
  names: (lang) => (lang === 'en' ? { resourceName: (id, fr) => (id === bath ? 'Nordic bath' : fr), optionTitle: (id, fr) => fr } : null),
  money: (cents) => `€${cents / 100}`,
  address: () => '1 chemin du Lac',
  companyName: () => 'Solio',
  basketSource: 'outsideSession',
  now: () => fx.NOW,
});

let hour = 10;
function bookWith(tenders, email) {
  const start = `${String(hour).padStart(2, '0')}:00`;
  hour += 1;
  const quote = fx.offer.quote({
    resourceId: bath, date: fx.DAY, start, coveredBand: 'day', coveredMinutes: 60,
  });
  const made = fx.offer.bookOutside({
    resourceId: bath, date: fx.DAY, start, end: quote.endTime, customer: { name: 'Léa Martin', email, phone: '0612345678' }, people: 2, fulfilments: [{ role: 'session', ...quote.session.line }], lines: [], tenders: tenders(quote), channel: 'mon-bain', terms: null, now: fx.NOW,
  });
  assert.equal(made.ok, true, JSON.stringify(made));
  return { id: made.bookingId, total: quote.session.totalCents, covers: quote.session.coveredCents };
}

test('rule 4: a booking made by the team says nothing of an online payment — the line is left out, not printed at 0 €', async () => {
  sent.length = 0;
  const { id } = bookWith(() => [], 'phone@example.test');
  await service.sendBookingConfirmation({ bookingId: id, to: 'phone@example.test' });
  assert.equal(sent[0].stableKey, 'session_booking_confirmation');
  assert.doesNotMatch(sent[0].text, /Réglé en ligne/);
  assert.match(sent[0].text, /- Personnes : 2 personnes\n\nVotre arrivée/);
});

test('rule 4: what was really paid online by card is the amount printed', async () => {
  sent.length = 0;
  const { id, total } = bookWith((quote) => [{ method: 'card', amountCents: quote.session.totalCents, source: 'payment-link:9' }], 'card@example.test');
  await service.sendBookingConfirmation({ bookingId: id, to: 'card@example.test' });
  assert.match(sent[0].text, new RegExp(`- Réglé en ligne : ${String(total / 100).replace('.', '[.,]')}`));
});

test('rule 24: a booking covered by a gift voucher, with no live voucher owner, gets the session’s own confirmation — nothing printed as paid online', async () => {
  sent.length = 0;
  const { id } = bookWith((quote) => [{
    method: 'prepaid', source: 'giftVoucher', ref: 'BC-2026-0042', label: 'Bon cadeau', covers: [{ role: 'session', amountCents: quote.session.coveredCents }],
  }], 'voucher@example.test');
  await service.sendBookingConfirmation({ bookingId: id, to: 'voucher@example.test' });
  assert.equal(sent[0].stableKey, 'session_booking_confirmation');
  assert.doesNotMatch(sent[0].text, /Réglé en ligne|bon cadeau/);
});

test('rule 4: the mail leaves in the client’s language when it is known', async () => {
  sent.length = 0;
  const { id } = bookWith(() => [], 'english@example.test');
  const client = fx.insert('clients', { firstName: 'Léa', lastName: 'Martin', email: 'english@example.test', emailLanguage: 'en' });
  fx.db.prepare('UPDATE resource_bookings SET clientId = ? WHERE id = ?').run(client, id);
  await service.sendBookingConfirmation({ bookingId: id, to: 'english@example.test' });
  assert.equal(sent[0].lang, 'en');
  assert.match(sent[0].text, /Thank you for your booking/);
});
