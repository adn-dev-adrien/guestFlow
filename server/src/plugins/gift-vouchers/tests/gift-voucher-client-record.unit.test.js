// specs/resources/outside-booking-client-record.md rules 11-12 — a voucher use books its session for a client record: the first and last name as the recipient typed them apart, the page's
// language, and never a rename of a client already known by the fallback name « Bénéficiaire du bon cadeau »; an e-mail the strict check refuses never reaches the booking.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const f = require('./periodFixtures');

const s = f.setup();
s.campaign('soir', 'evening');
s.settingsStore.set('leftoverDrinkArticleRef', `option:${s.ids.drink}`);
s.db.prepare('UPDATE resources SET heatUpMinutes = 120 WHERE id = ?').run(s.ids.bath);

async function bookedUse(over, { anonymous = false } = {}) {
  s.clock.at = new Date('2026-11-17T08:00:00Z'); // 09:00 Paris, a Tuesday // date-literal-ok: the suite runs on its own clock
  const voucher = s.sell('soir', 'weekend');
  if (anonymous) s.db.prepare("UPDATE gift_voucher_orders SET recipientFirstName = '', recipientLastName = '', recipientName = ''").run();
  const first = Object.keys(s.slotsOf(voucher, f.TUESDAY, 60)).sort()[0];
  const held = await s.confirm(voucher, f.TUESDAY, first, { extraMinutes: 60, ...over });
  if (!held.ok) return { held };
  const use = s.db.prepare('SELECT * FROM gift_voucher_uses ORDER BY id DESC LIMIT 1').get();
  s.api.useService.paid({ ref: use.id, linkId: use.linkId, amountCents: use.dueCents });
  const booked = s.db.prepare('SELECT * FROM gift_voucher_uses WHERE id = ?').get(use.id);
  const client = booked.bookingId ? s.db.prepare('SELECT c.* FROM clients c JOIN resource_bookings b ON b.clientId = c.id WHERE b.id = ?').get(booked.bookingId) : null;
  return { held, use: booked, client };
}

test('rule 11b — the first and last name typed apart, and the page\'s language, reach the client record', async () => {
  const { use, client } = await bookedUse({
    email: 'marie.claire@example.test', firstName: 'Marie Claire', lastName: 'Dupont', language: 'en',
  });
  assert.equal(use.state, 'booked');
  assert.deepEqual([client.firstName, client.lastName, client.emailLanguage], ['Marie Claire', 'Dupont', 'en']);
});

test('rule 11b — a use with no name never renames the client already known by that e-mail', async () => {
  s.db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Jeanne', 'Moreau', 'jeanne.moreau@example.test')").run();
  const { client } = await bookedUse({ email: 'jeanne.moreau@example.test' }, { anonymous: true });
  assert.deepEqual([client.firstName, client.lastName], ['Jeanne', 'Moreau']);
});

test('rule 11b — a use with no name and no known client makes a record under the fallback name', async () => {
  const { client } = await bookedUse({ email: 'anonyme@example.test' }, { anonymous: true });
  assert.equal(client.lastName, 'Bénéficiaire du bon cadeau');
});

test('rule 11a — an e-mail the strict check refuses (a comma) is refused up front, nothing held', async () => {
  const before = s.db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_uses').get().n;
  const { held } = await bookedUse({ email: 'a,b@example.test' });
  assert.equal(held.ok, false);
  assert.equal(held.code, 'EMAIL_INVALID');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM gift_voucher_uses').get().n, before);
});
