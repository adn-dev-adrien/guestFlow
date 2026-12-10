// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 17 + rule 31 (loop r1 M1, path b) — the payment of an evening-weekend voucher use on a day-week slot judges the offered hour by what is
// booked, never by « now »: the heating that could not start before the slot five minutes after the confirmation does not turn the paid use into a refund. Another booking taking the second hour while
// the hold had lapsed still owes the money back.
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

async function confirmedUse() {
  s.clock.at = new Date('2026-11-17T08:00:00Z'); // 09:00 Paris, a Tuesday // date-literal-ok: the suite runs on its own clock
  const voucher = s.sell('soir', 'weekend');
  const slots = s.slotsOf(voucher, f.TUESDAY, 60);
  const first = Object.keys(slots).sort()[0];
  const held = await s.confirm(voucher, f.TUESDAY, first, { extraMinutes: 60 });
  assert.equal(held.ok, true, JSON.stringify(held));
  const use = s.db.prepare('SELECT * FROM gift_voucher_uses ORDER BY id DESC LIMIT 1').get();
  return { voucher, use };
}

test('rule 31 — the use confirmed with the offered hour is booked when the bank answers five minutes later, the heating notwithstanding', async () => {
  const { use } = await confirmedUse();
  s.clock.at = new Date('2026-11-17T08:05:00Z'); // date-literal-ok: the suite runs on its own clock
  const out = s.api.useService.paid({ ref: use.id, linkId: use.linkId, amountCents: use.dueCents });
  assert.equal(s.db.prepare('SELECT state FROM gift_voucher_uses WHERE id = ?').get(use.id).state, 'booked', JSON.stringify([out, s.db.prepare('SELECT note FROM gift_voucher_uses WHERE id = ?').get(use.id)]));
});

test('rule 31 — control: the second hour taken by another booking after the hold lapsed still owes the money back', async () => {
  const { use } = await confirmedUse();
  s.clock.at = new Date('2026-11-17T08:05:00Z'); // date-literal-ok: the suite runs on its own clock
  s.db.prepare('DELETE FROM resource_booking_holds').run();
  const second = s.db.prepare('SELECT startTime, endTime FROM gift_voucher_uses WHERE id = ?').get(use.id);
  const [h, m] = second.startTime.split(':').map(Number);
  const hourStart = `${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const hourEnd = `${String(h + 2).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  s.db.prepare(`INSERT INTO resource_bookings (resourceId, clientId, date, startTime, endTime, totalPrice, paid) VALUES (?, ?, ?, ?, ?, 0, 0)`)
    .run(s.ids.bath, s.ids.client, f.TUESDAY, hourStart, hourEnd);
  const out = s.api.useService.paid({ ref: use.id, linkId: use.linkId, amountCents: use.dueCents });
  assert.equal(s.db.prepare('SELECT state FROM gift_voucher_uses WHERE id = ?').get(use.id).state, 'refund_owed', JSON.stringify(out));
});
