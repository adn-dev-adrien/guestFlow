// specs/guest-app/guest-app-arrival-time.md rules 14-18 — the money invariants of an hour change, over the whole matrix:
// channel × what is collected × note / card × hour earlier / same (a bath line alone) / later. After every success:
// the quoted total is the new money asked, what was collected is never asked again nor lowered, the buckets add up to the final price,
// and an ordinary fiche save of the stored body changes nothing.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row, nearArrival } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const { toCents } = require('../shared/money');

seed();
const controller = require('../domains/reservations/controllers/reservationsController');
const now = new Date();

const STATES = {
  unpaid: () => null,
  'deposit paid': (id) => {
    const r = row(id);
    db.prepare('UPDATE reservations SET depositAmount = 100, balanceAmount = ?, depositPaid = 1, depositPaidDate = ? WHERE id = ?').run(r.balanceAmount - 100, '2026-12-01', id); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  },
  'balance paid': (id) => db.prepare("UPDATE reservations SET balancePaid = 1, balancePaidDate = '2026-12-01' WHERE id = ?").run(id), // date-literal-ok: a recorded value or a pure function's input, never compared with today
  'complement collected': (id) => db.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = '2026-12-01' WHERE id = ?").run(id), // date-literal-ok: a recorded value or a pure function's input, never compared with today
};
const BUCKETS = [['depositAmount', 'depositPaid'], ['balanceAmount', 'balancePaid'], ['complementAmount', 'complementPaid'], ['endOfStayComplementAmount', 'endOfStayComplementPaid']];
const sumOf = (r) => BUCKETS.reduce((total, [amount]) => total + toCents(r[amount]), 0);
const unpaidOf = (r) => BUCKETS.reduce((total, [amount, paid]) => total + (Number(r[paid] || 0) === 1 ? 0 : toCents(r[amount])), 0);
const stateOf = (id) => JSON.stringify({ r: { ...row(id), updatedAt: null }, l: db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? ORDER BY lineId').all(id) });
const BATH_ONLY = [{ articleRef: 'custom', label: 'Soir du bain', amount: 10 }];

for (const platform of ['direct', 'Autre plateforme']) {
  for (const [stateName, setState] of Object.entries(STATES)) {
    for (const payment of ['note', 'card']) {
      for (const [hourName, time, requests] of [['earlier', '13:00', []], ['same + a bath line', '14:00', BATH_ONLY], ['later', '17:00', []], ['lower', '15:00', []]]) {
        test(`${platform} / ${stateName} / ${payment} / ${hourName}`, () => {
          const id = stay({ platform, checkInTime: '14:00', depositDisabled: 0 });
          setState(id);
          const now = nearArrival(id);
          const before = row(id);
          const quote = atc.quote(id, { time, requests, now });
          const asked = quote.status === 200 ? quote.totalCents : null;
          const card = payment === 'card' && asked > 0;
          const done = atc.apply(id, {
            time, requests, now, payment: card ? 'card' : (asked > 0 ? 'note' : 'none'),
            ...(card ? { paid: { amountCents: asked, paidDate: '2026-12-03', ref: '9', source: 'guestOrder' }, orderRef: 'order:9' } : {}), // date-literal-ok: a recorded value or a pure function's input, never compared with today
          });
          const after = row(id);
          if (quote.status !== 200) {
            assert.equal(done.status, quote.status, 'a refused quote is refused on the write too');
            assert.equal(sumOf(after), sumOf(before));
            return;
          }
          assert.equal(done.status, 200, JSON.stringify(done));
          assert.equal(done.totalCents, quote.totalCents, 'the quoted total is what the write bills');
          assert.equal(sumOf(after) + (done.settledCents || 0), toCents(after.finalPrice), 'the buckets, plus what the card settled, add up to the final price');
          assert.equal(toCents(after.finalPrice) - toCents(before.finalPrice), asked, 'the final price moves by the quoted total');
          for (const [amount, paid] of BUCKETS) {
            if (Number(before[paid] || 0) === 1) assert.ok(toCents(after[amount]) >= toCents(before[amount]), `${amount} collected is never lowered`);
          }
          if (asked > 0 && card) assert.equal(unpaidOf(after), unpaidOf(before), 'the card paid the whole difference: nothing more to collect');
          else if (asked > 0) assert.equal(unpaidOf(after) - unpaidOf(before), asked, 'the note adds exactly the quoted money to what is still to collect');
          else assert.ok(unpaidOf(after) <= unpaidOf(before), 'nothing is asked');
          if (stateName === 'balance paid' && asked <= 0) assert.equal(sumOf(after) - unpaidOf(after), sumOf(before) - unpaidOf(before), 'what was collected stays');
          const saved = stateOf(id);
          const result = controller.performUpdate(id, storedBody(id));
          assert.equal(result.status, 200, JSON.stringify(result.body));
          assert.equal(stateOf(id), saved, 'an ordinary fiche save of the stored body changes nothing');
        });
      }
    }
  }
}

test('a bath-only move leaves an early line stored in the balance where it is, whatever the channel', () => {
  const id = stay({ checkInTime: '14:00' });
  db.prepare("UPDATE reservations SET balancePaid = 1, balancePaidDate = '2026-12-01' WHERE id = ?").run(id); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  const before = db.prepare('SELECT inComplement, totalPrice FROM reservation_options WHERE reservationId = ?').get(id);
  const done = atc.apply(id, { time: '14:00', requests: BATH_ONLY, payment: 'note', now });
  assert.equal(done.status, 200);
  assert.deepEqual(db.prepare("SELECT inComplement, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = (SELECT id FROM options WHERE autoOptionType = 'early_check_in')").get(id), before);
  assert.equal(row(id).balanceAmount, 400);
});

test('an early option the stay does not store is not pulled in by a bath move, nor does it move the balance', () => {
  const id = stay({ checkInTime: '16:00' });
  const before = row(id);
  assert.equal(atc.quote(id, { time: '16:00', requests: BATH_ONLY, now }).totalCents, 1000);
  assert.equal(atc.apply(id, { time: '16:00', requests: BATH_ONLY, payment: 'note', now }).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = (SELECT id FROM options WHERE autoOptionType = 'early_check_in')").get(id).n, 0);
  assert.equal(row(id).balanceAmount, before.balanceAmount);
  assert.equal(row(id).finalPrice - before.finalPrice, 10);
});

test('an early option enabled after the booking, at a stored hour already early: only a changed hour sells it, in full', () => {
  const id = stay({ checkInTime: '14:00' });
  db.prepare('DELETE FROM reservation_options WHERE reservationId = ?').run(id);
  db.prepare('UPDATE reservations SET finalPrice = 360, balanceAmount = 360 WHERE id = ?').run(id);
  assert.equal(atc.quote(id, { time: '14:00', now }).totalCents, 0);
  assert.equal(atc.quote(id, { time: '13:00', now }).totalCents, 6000, 'never billed: the whole surcharge of the hour');
  const done = atc.apply(id, { time: '13:00', payment: 'note', now });
  assert.equal(done.totalCents, 6000);
  assert.equal(row(id).finalPrice, 420);
  assert.equal(row(id).complementAmount, 60, 'the line this gesture sells joins the arrival complement');
});

for (const [stateName, setState] of Object.entries({ 'balance paid': STATES['balance paid'], 'deposit paid': STATES['deposit paid'] })) {
  test(`I2 — a later hour over a surcharge collected in the ${stateName.split(' ')[0]} is accepted, kept, total 0, never OVERPAID`, () => {
    const id = stay({ checkInTime: '14:00', depositDisabled: 0 });
    setState(id);
    if (stateName === 'deposit paid') db.prepare('UPDATE reservations SET balancePaid = 1, balancePaidDate = ? WHERE id = ?').run('2026-12-01', id); // date-literal-ok: a recorded value or a pure function's input, never compared with today
    const now = nearArrival(id);
    const before = row(id);
    for (const time of ['15:00', '17:00']) {
      const quote = atc.quote(id, { time, now });
      assert.deepEqual([quote.status, quote.totalCents, quote.dueTime], [200, 0, '14:00'], JSON.stringify(quote));
    }
    const done = atc.apply(id, { time: '17:00', payment: 'none', acceptedTotalCents: 0, now });
    assert.deepEqual([done.status, done.totalCents, done.overpaidCents], [200, 0, 0], JSON.stringify(done));
    assert.equal(row(id).earlyArrivalDueTime, '14:00');
    assert.equal(row(id).finalPrice, before.finalPrice, 'the collected line stays billed');
  });
}
