// specs/gift-vouchers/gift-voucher-campaigns.md rule 29 (loop M2, 2026-11-28) — a remainder paid but not honoured (the amount differs, the slot changed, the voucher was cancelled) flags the money
// « à rembourser » AND gives the voucher and the slot back at once: the guest's money is refunded on its payment, and the voucher is not left at 0 until a job that only looks at « held » uses.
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
const { api, db } = fx.openShop({ resources: () => offerOfBath.offer, payments: links.payments });
api.campaigns.insert(campaignRules.validateCampaign(fx.bathCampaign(ids), fx.rulesContext(api)).value);

const MONDAY = '2026-11-16'; // date-literal-ok: the suite runs on its own clock, never the real today
const day = (n) => new Date(Date.parse(`${MONDAY}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const PARTIES = {
  recipientFirstName: 'Léa', recipientLastName: 'Martin', senderName: 'Paul', message: '', email: 'paul@example.test', language: 'fr',
};
const issue = () => {
  const out = api.offerService.issueDirect({
    request: { slug: 'bain-jour' }, parties: PARTIES, outcome: 'paid', paymentMethod: 'cash', actor: 'user:7',
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  return { id: out.voucherId, code: sdk.coreModule('encryption').safeDecrypt(api.vouchers.find(out.voucherId).codeEncrypted).value };
};
const confirm = (voucher, date) => api.useService.confirm({
  code: voucher.code, start: `${date}T18:00`, email: 'lea@example.test', phone: '06 12 34 56 78', termsVersionId: 9, visitor: { ip: '10.0.0.9' },
});
const openSlotHolds = () => db.prepare('SELECT COUNT(*) AS n FROM resource_booking_holds WHERE releasedAt IS NULL').get().n;

test('a remainder paid with the wrong amount is owed back and the voucher and the slot are free again at once', async () => {
  const voucher = issue();
  const date = day(5);
  const holds = openSlotHolds();
  const confirmed = await confirm(voucher, date);
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const [held] = api.uses.heldOf(voucher.id);
  assert.equal(api.vouchers.find(voucher.id).balanceCents, 0, 'held while the remainder is awaited');
  assert.equal(openSlotHolds(), holds + 1);

  const outcome = api.useService.paid({ ref: String(held.id), linkId: 42, amountCents: held.dueCents - 100 });
  assert.deepEqual([outcome.refundOwed, outcome.reason], [true, 'montant payé différent du reste à payer']);
  assert.equal(api.uses.find(held.id).state, 'refund_owed');
  const after = api.vouchers.find(voucher.id);
  assert.equal(after.balanceCents, after.amountCents, 'the voucher is usable again');
  assert.equal(api.movements.list(voucher.id).some((m) => m.kind === 'release'), true, 'the hold is released on the ledger');
  assert.equal(openSlotHolds(), holds, 'the slot is free again');
  assert.deepEqual(api.uses.heldOf(voucher.id), []);

  api.useService.paid({ ref: String(held.id), linkId: 42, amountCents: held.dueCents - 100 });
  assert.equal(api.movements.list(voucher.id).filter((m) => m.kind === 'release').length, 1, 'told twice, released once');
  const again = await confirm(voucher, date);
  assert.equal(again.ok, true, 'the recipient can choose another time with the same voucher');
});

test('a refused use told again with the right amount books nothing and takes no voucher hold', async () => {
  const voucher = issue();
  const confirmed = await confirm(voucher, day(6));
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const [held] = api.uses.heldOf(voucher.id);
  api.useService.paid({ ref: String(held.id), linkId: 43, amountCents: held.dueCents - 100 });
  assert.equal(api.uses.find(held.id).state, 'refund_owed');
  const holds = openSlotHolds();
  const holdMovements = () => api.movements.list(voucher.id).filter((m) => m.kind === 'hold').length;
  const before = holdMovements();

  const outcome = api.useService.paid({ ref: String(held.id), linkId: 43, amountCents: held.dueCents });
  assert.equal(outcome.refundOwed, true);
  assert.equal(api.uses.find(held.id).state, 'refund_owed');
  assert.equal(holdMovements(), before, 'no new hold on the voucher');
  assert.equal(api.vouchers.find(voucher.id).balanceCents, api.vouchers.find(voucher.id).amountCents);
  assert.equal(openSlotHolds(), holds);
});
