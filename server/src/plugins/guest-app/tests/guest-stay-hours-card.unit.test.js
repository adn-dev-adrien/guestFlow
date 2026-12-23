// specs/guest-app/guest-app-early-late-booking.md rules 1-5, 21 — the one « Vos horaires » card: when it shows, its states, its words in both languages, the arrival part gone
// after the SAS and on the eve of the departure, the push with one line per hour changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const arrivalTime = require('../arrivalTime');

const STAY = { startDate: '2099-07-06', endDate: '2099-07-09' };

test('rules 1-2 — the card shows from the first day the stay is open until the eve of the departure at 20:00, never on the departure day', () => {
  const shows = (today, nowTime = '12:00', extra = {}) => arrivalTime.cardShows({ ...STAY, today, nowTime, ...extra });
  assert.equal(shows('2099-07-04'), true);
  assert.equal(shows('2099-07-08', '19:59'), true);
  assert.equal(shows('2099-07-08', '20:00'), false);
  assert.equal(shows('2099-07-09'), false);
});

test('rule 4 — the arrival part goes once the arrival SAS is done and on the eve of the departure', () => {
  assert.equal(arrivalTime.arrivalPartShows({ ...STAY, today: '2099-07-05', validated: false }), true);
  assert.equal(arrivalTime.arrivalPartShows({ ...STAY, today: '2099-07-05', validated: true }), false);
  assert.equal(arrivalTime.arrivalPartShows({ ...STAY, today: '2099-07-08', validated: false }), false);
});

test('rule 3 — states: choose (refundable window, closable), say, said, departure-only, pending', () => {
  const base = { time: '16:00', checkOutTime: '10:00', startDate: STAY.startDate };
  const choose = arrivalTime.cardView({ ...base, answered: false, refundable: true });
  assert.deepEqual([choose.state, choose.closable, choose.action.key], ['choose', true, 'say']);
  assert.equal(arrivalTime.cardView({ ...base, answered: false }).state, 'say');
  const said = arrivalTime.cardView({ ...base, answered: true });
  assert.deepEqual([said.state, said.action.key, said.closable], ['said', 'change', false]);
  assert.match(said.title, /16 h/);
  assert.match(said.title, /10 h/);
  const departure = arrivalTime.cardView({ ...base, answered: true, arrivalPart: false });
  assert.deepEqual([departure.state, departure.action.key], ['departure', 'change']);
  assert.equal(arrivalTime.cardView({ ...base, answered: true, arrivalPart: false, departureOpen: false }).action, null);
  const pending = arrivalTime.cardView({ ...base, answered: false, pending: { orderId: 41, time: '14:00', paymentUrl: 'https://pay.test/l' } });
  assert.deepEqual([pending.state, pending.action.key, pending.pending.orderId], ['pending', 'resume', 41]);
});

test('rule 5 — the words come in English too', () => {
  const said = arrivalTime.cardView({ time: '16:00', checkOutTime: '10:00', startDate: STAY.startDate, answered: true, lang: 'en' });
  assert.match(said.title, /16/);
  assert.notEqual(said.title, arrivalTime.cardView({ time: '16:00', checkOutTime: '10:00', startDate: STAY.startDate, answered: true }).title);
});

test('rule 6 — an hour of a picker: an included hour says so, a paying hour carries the server’s amount', () => {
  const included = arrivalTime.timeView({ time: '16:00', state: 'included' });
  const paying = arrivalTime.timeView({ time: '14:00', state: 'early', surchargeCents: 4000, owedCents: 4000 });
  assert.deepEqual([included.included, paying.included, paying.surcharge], [true, false, 40]);
  assert.match(paying.priceLabel, /40/);
});

test('rule 21 — one push line per hour changed', () => {
  const push = arrivalTime.pushOf({
    lodging: 'La Granja', name: 'Claire Morel', startDate: STAY.startDate, endDate: STAY.endDate, from: '16:00', to: '14:00', surchargeCents: 7429, settled: 'card',
    arrivalCents: 4000, departure: { from: '10:00', to: '12:00', surchargeCents: 3429 },
  });
  assert.match(push.body, /14 h/);
  assert.match(push.body, /12 h/);
  assert.match(push.body, /payé/);
});
