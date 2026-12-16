// specs/gift-vouchers/gift-voucher-campaigns.md rule 15 (L8, G18) — the slot list excludes the voucher's own hold exactly as the recap does: a recipient back from the bank page still sees, and
// may choose again, the slot the recap accepts; another voucher's list still hides it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const f = require('./periodFixtures');

const s = f.setup();
s.db.prepare('UPDATE resources SET slotDuration = 60 WHERE id = ?').run(s.ids.bath);
s.campaign('jour', 'day', ['week']);

test('the voucher\'s own held slot stays in its list and is refused to another voucher\'s', async () => {
  const mine = s.sell('jour', 'week');
  const other = s.sell('jour', 'week');
  const request = { extraMinutes: 60 };
  assert.ok(Object.keys(s.slotsOf(mine, f.TUESDAY, 60)).includes('10:00'), 'free before the hold');
  const confirmed = await s.confirm(mine, f.TUESDAY, '10:00', request);
  assert.ok(confirmed.ok && confirmed.data.payUrl, JSON.stringify(confirmed));
  assert.ok(s.quoteOf(mine, f.TUESDAY, '10:00', request).ok, 'the recap accepts its own slot');
  assert.ok(Object.keys(s.slotsOf(mine, f.TUESDAY, 60)).includes('10:00'), 'the list shows the slot the recap accepts');
  assert.ok(!Object.keys(s.slotsOf(other, f.TUESDAY, 60)).includes('10:00'), 'another voucher\'s list does not');
  assert.equal(s.quoteOf(other, f.TUESDAY, '10:00', request).ok, false);
});

// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 17 (G18) — a recipient who comes back from the bank page asks the recap of the slot their own use holds: the voucher's own hold
// never takes the slot (nor the offered hour's block, nor the extra-time steps) from its own recap. Another visitor's hold still does.
// These cases need 30-minute slots: they set it for their own run, then give the file's 60 back. They sit at 13:00 and 17:00 (the first test of this file holds Tuesday 10:00-12:00, and a hold keeps its neighbours' buffer).
const withThirtyMinuteSlots = async (fn) => {
  s.db.prepare('UPDATE resources SET slotDuration = 30 WHERE id = ?').run(s.ids.bath);
  try {
    await fn();
  } finally {
    s.db.prepare('UPDATE resources SET slotDuration = 60 WHERE id = ?').run(s.ids.bath);
  }
};
let eveningCampaign = false;
const ensureEvening = () => {
  if (eveningCampaign) return;
  eveningCampaign = true;
  s.create({
    ...s.hour, name: 'soir', slug: 'soir', composition: { resourceId: s.ids.bath, band: 'evening', minutes: 60, options: [] }, addOns: [], extraTimeMaxMinutes: 120, periods: ['week', 'weekend'],
  });
};

test('rule 17 (G18) — the recap of the slot the voucher\'s own held use sits on still answers, with its offered hour and its extra-time steps', () => withThirtyMinuteSlots(async () => {
  ensureEvening();
  const voucher = s.sell('soir', 'weekend');
  const request = { extraMinutes: 30 };
  const before = s.quoteOf(voucher, f.TUESDAY, '13:00', request);
  assert.equal(before.ok, true, JSON.stringify(before));
  const held = await s.confirm(voucher, f.TUESDAY, '13:00', request);
  assert.equal(held.ok, true, JSON.stringify(held));
  const again = s.quoteOf(voucher, f.TUESDAY, '13:00', request);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(again.data.gifts, before.data.gifts);
  assert.equal(again.data.end, before.data.end);
  assert.deepEqual(again.data.extraTimePrices, before.data.extraTimePrices);
}));

test('rule 17 (G18) — another visitor\'s hold on the slot still refuses it', () => withThirtyMinuteSlots(async () => {
  ensureEvening();
  const voucher = s.sell('soir', 'weekend');
  const other = s.offerOfBath.offer.hold({ resourceId: s.ids.bath, date: f.TUESDAY, start: '17:00', end: '18:00', ref: 'other-visitor', now: s.clock.at });
  assert.equal(other.ok, true);
  const taken = s.quoteOf(voucher, f.TUESDAY, '17:00');
  assert.equal(taken.ok, false);
  assert.equal(taken.code, 'SLOT_TAKEN');
}));
