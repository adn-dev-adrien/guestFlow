// specs/resources/session-booking-billing-address.md rules 2, 3, 5, 6, 7 — « Mon bain »: the billing address is asked only when a remainder is to pay, judged by the shared module, kept with the use until the bank
// confirms, and carried to the client record and the booking.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./campaignFixtures');
const sdk = require('../../sdk');
const campaignRules = require('../campaignRules');
const use = require('./useFixture');

const ids = fx.seedCatalogue();
const offerOfBath = use.bookingOffer();
const links = use.paymentLinks();
const shop = fx.openShop({ resources: () => offerOfBath.offer, payments: links.payments });
const { api, db } = shop;
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api)).value);

const BILLING = { street: '3 rue des Lilas', postcode: '1000', city: 'Bruxelles', country: 'BE' };
const voucher = () => {
  const out = api.offerService.issueDirect({
    request: { slug: 'bain-jour' }, parties: { recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: '', language: 'fr' }, outcome: 'paid', paymentMethod: 'cash', actor: 'user:7',
  });
  return { code: sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value };
};
const confirm = (over) => api.useService.confirm({
  code: voucher().code, email: 'lea@example.test', phone: '06 12 34 56 78', firstName: 'Léa', lastName: 'Martin', people: 2, termsVersionId: 9, visitor: { ip: '10.0.0.9' }, ...over,
});

test('rule 2 — a voucher covering the whole session asks nothing: `billing` is neither judged nor kept', async () => {
  const booked = await confirm({ start: '2026-11-17T10:00', billing: { street: '' } }); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.equal(booked.data.booked, true, JSON.stringify(booked));
  assert.equal(db.prepare('SELECT billing FROM gift_voucher_uses ORDER BY id DESC').get().billing, null);
});

test('rules 2, 3 — with a remainder to pay: no `billing` at all is accepted (older connector), a wrong one is refused with its field', async () => {
  const held = await confirm({ start: '2026-11-18T18:00' }); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.equal(held.ok, true, JSON.stringify(held));
  const refused = await confirm({ start: '2026-11-19T18:00', billing: { ...BILLING, country: 'FR' } }); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.deepEqual([refused.ok, refused.code, refused.field, refused.message.fr], [false, 'BILLING_INVALID', 'billing.postcode', 'Code postal : 5 chiffres.']);
});

test('rules 5, 6, 7 — a remainder paid books the session with the typed address on the client record and the country on the booking', async () => {
  const held = await confirm({ start: '2026-11-20T18:00', billing: BILLING }); // date-literal-ok: the suite runs on its own clock, never the real today
  assert.equal(held.ok, true, JSON.stringify(held));
  const row = db.prepare('SELECT * FROM gift_voucher_uses ORDER BY id DESC').get();
  assert.deepEqual(JSON.parse(row.billing), BILLING);
  assert.equal(api.useService.paid({ ref: String(row.id), linkId: 1, amountCents: row.dueCents }).effect, 'bath-booked');
  const booking = db.prepare('SELECT billingCountry, clientId FROM resource_bookings WHERE id = ?').get(api.uses.find(row.id).bookingId);
  assert.equal(booking.billingCountry, 'BE');
  const client = db.prepare('SELECT street, postalCode, city FROM clients WHERE id = ?').get(booking.clientId);
  assert.deepEqual([client.street, client.postalCode, client.city], ['3 Rue des lilas', '1000', 'Bruxelles']);
});
