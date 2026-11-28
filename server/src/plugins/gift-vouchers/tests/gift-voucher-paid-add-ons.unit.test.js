// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 31 + site-outside-resource-booking rule 45 (loop r1 M1, path a, voucher side) — the payment of a confirmed use books the add-ons the
// recipient chose, whatever the operator did to the campaign's list between the confirmation and the bank's word; only the shape of the stored choice is judged again.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const f = require('./periodFixtures');

const s = f.setup();
s.create({ ...s.hour, name: 'avec', slug: 'avec', composition: { resourceId: s.ids.bath, band: 'day', minutes: 60, options: [] }, periods: ['week', 'weekend'], addOns: [`option:${s.ids.drink}`] });

async function confirmedUse() {
  s.clock.at = new Date('2026-11-17T08:00:00Z'); // date-literal-ok: the suite runs on its own clock
  const voucher = s.sell('avec', 'week');
  const first = Object.keys(s.slotsOf(voucher, f.TUESDAY, 0)).sort()[0];
  const held = await s.confirm(voucher, f.TUESDAY, first, { addOns: [{ articleRef: `option:${s.ids.drink}`, qty: 1 }] });
  assert.equal(held.ok, true, JSON.stringify(held));
  return s.db.prepare('SELECT * FROM gift_voucher_uses ORDER BY id DESC LIMIT 1').get();
}
const stateOf = (use) => s.db.prepare('SELECT state, note FROM gift_voucher_uses WHERE id = ?').get(use.id);

test('rule 31 — an add-on removed from the campaign between the confirmation and the payment is still booked', async () => {
  const use = await confirmedUse();
  s.db.prepare("UPDATE gift_voucher_campaigns SET addOns = '[]' WHERE slug = 'avec'").run();
  s.clock.at = new Date('2026-11-17T08:05:00Z'); // date-literal-ok: the suite runs on its own clock
  const out = s.api.useService.paid({ ref: use.id, linkId: use.linkId, amountCents: use.dueCents });
  assert.equal(stateOf(use).state, 'booked', JSON.stringify([out, stateOf(use)]));
  s.db.prepare("UPDATE gift_voucher_campaigns SET addOns = ? WHERE slug = 'avec'").run(JSON.stringify([`option:${s.ids.drink}`]));
});

test('rule 31 — control: a stored add-on of a malformed shape is still refused at payment', async () => {
  const use = await confirmedUse();
  s.db.prepare('UPDATE gift_voucher_uses SET addOns = ? WHERE id = ?').run(JSON.stringify([{ articleRef: `option:${s.ids.drink}`, qty: 0 }]), use.id);
  s.clock.at = new Date('2026-11-17T08:05:00Z'); // date-literal-ok: the suite runs on its own clock
  s.api.useService.paid({ ref: use.id, linkId: use.linkId, amountCents: use.dueCents });
  assert.equal(stateOf(use).state, 'refund_owed');
});
