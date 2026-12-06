/**
 * specs/site/site-analytics-finer-measurement.md rules 2, 4, 6 and 10 — the pure helpers of the finer
 * audience events (`assets/funnel-parts.js`), loaded as the browser loads them, minus the DOM.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const funnel = require(path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking', 'assets', 'funnel-parts.js'));

const BUCKETS = ['0-7', '8-30', '31-90', '91+'];

test('monthOf returns the YYYY-MM of an ISO date and nothing else (rule 2)', () => {
  assert.strictEqual(funnel.monthOf('2027-07-14'), '2027-07'); // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.monthOf('2027-12-31'), '2027-12'); // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.monthOf(''), '');
  assert.strictEqual(funnel.monthOf('not a date'), '');
});

test('leadBucket only ever returns one of the four closed buckets (rule 2)', () => {
  for (let n = -5; n < 400; n++) {
    const d = new Date(Date.UTC(2027, 0, 1) + n * 86400000).toISOString().slice(0, 10); // date-literal-ok: pure helper, both dates passed in, never compared with today
    assert.ok(BUCKETS.includes(funnel.leadBucket('2027-01-01', d)), `day ${n}`); // date-literal-ok: pure helper, both dates passed in, never compared with today
  }
});

test('fieldKey maps any element to the closed list and never reads a value (rule 2)', () => {
  const hostile = { name: 'x', id: 'y', type: 'text', value: 'jean.dupont@example.test', dataset: {} };
  assert.strictEqual(funnel.fieldKey(hostile), 'none');
  assert.strictEqual(funnel.fieldKey({ dataset: { gfField: 'email' }, type: 'email', value: 'a@b.test' }), 'email');
  assert.strictEqual(funnel.fieldKey({ dataset: { gfField: 'iban' } }), 'none');
  assert.strictEqual(funnel.fieldKey({ type: 'tel', dataset: {} }), 'phone');
  assert.strictEqual(funnel.fieldKey({ type: 'email', dataset: {} }), 'email');
  assert.strictEqual(funnel.fieldKey({ name: 'terms', dataset: {} }), 'terms');
  assert.strictEqual(funnel.fieldKey(null), 'none');
  for (const el of [hostile, { dataset: { gfField: 'recipient' } }, { id: 'amount' }]) {
    assert.ok(funnel.FIELD_KEYS.includes(funnel.fieldKey(el)));
  }
});

test('leadBucket cuts at 7, 30 and 90 days (rule 4)', () => {
  const at = (days) => funnel.leadBucket('2027-03-01', new Date(Date.UTC(2027, 2, 1) + days * 86400000).toISOString().slice(0, 10)); // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(at(0), '0-7');
  assert.strictEqual(at(7), '0-7');
  assert.strictEqual(at(8), '8-30');
  assert.strictEqual(at(30), '8-30');
  assert.strictEqual(at(31), '31-90');
  assert.strictEqual(at(90), '31-90');
  assert.strictEqual(at(91), '91+');
});

test('leadBucket counts calendar days across a month end, a year end and a leap day (rule 4)', () => {
  assert.strictEqual(funnel.leadBucket('2027-12-28', '2028-01-04'), '0-7'); // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.leadBucket('2027-12-28', '2028-01-05'), '8-30'); // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.leadBucket('2028-02-20', '2028-03-01'), '8-30'); // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.leadBucket('2027-01-31', '2027-03-02'), '8-30'); // date-literal-ok: pure helper, both dates passed in, never compared with today
});

test('leadBucket puts a past arrival in 0-7 and does not drift with the time zone (rule 4)', () => {
  assert.strictEqual(funnel.leadBucket('2027-03-10', '2027-03-01'), '0-7'); // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.leadBucket('2027-03-28', '2027-03-29'), '0-7'); // across the spring clock change // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.leadBucket('2027-10-30', '2027-11-06'), '0-7'); // across the autumn clock change // date-literal-ok: pure helper, both dates passed in, never compared with today
  assert.strictEqual(funnel.leadBucket('', '2027-03-01'), ''); // date-literal-ok: pure helper, both dates passed in, never compared with today
});

test('monthOf is the month of the requested arrival (rule 4)', () => {
  assert.strictEqual(funnel.monthOf('2027-08-01'), '2027-08'); // date-literal-ok: pure helper, both dates passed in, never compared with today
});

/** Feeds a list of events through the reducer; returns every `fire` that came out. */
function run(events, from) {
  let state = from || null;
  const fired = [];
  for (const ev of events) {
    const r = funnel.abandonState(state, ev);
    state = r.state;
    if (r.fire) fired.push(r.fire);
  }
  return { fired, state };
}
const open = { type: 'open', kind: 'booking' };
const step = (s) => ({ type: 'step', step: s });
const field = (f) => ({ type: 'field', field: f });

test('a booking drawer closed at step 2 fires once with the furthest step and the last field (rule 6)', () => {
  const { fired } = run([open, step('dates'), step('quote'), step('step2'), field('firstName'), field('email'), { type: 'leave' }, { type: 'leave' }]);
  assert.deepStrictEqual(fired, [{ step: 'step2', field: 'email' }]);
});

test('a booking that sent its request never fires (rule 6)', () => {
  const { fired } = run([open, step('dates'), step('quote'), step('step2'), { type: 'done' }, { type: 'leave' }]);
  assert.deepStrictEqual(fired, []);
});

test('closing a booking drawer before the dates are set fires nothing (rule 6)', () => {
  assert.deepStrictEqual(run([open, field('email'), { type: 'leave' }]).fired, []);
});

test('a booking left on an unavailable period reports it, with no field as none (rule 6)', () => {
  assert.deepStrictEqual(run([open, step('dates'), step('unavailable'), { type: 'leave' }]).fired, [{ step: 'unavailable', field: 'none' }]);
});

test('a later quote does not move the booking step back (rule 6)', () => {
  assert.deepStrictEqual(run([open, step('dates'), step('step2'), step('quote'), { type: 'leave' }]).fired, [{ step: 'step2', field: 'none' }]);
});

test('reopening a booking drawer starts a new opening (rule 6)', () => {
  const { fired } = run([open, step('dates'), field('email'), { type: 'leave' }, open, { type: 'leave' }, open, step('dates'), { type: 'leave' }]);
  assert.deepStrictEqual(fired, [{ step: 'dates', field: 'email' }, { step: 'dates', field: 'none' }]);
});

test('a field outside the closed list never reaches an event (rule 6)', () => {
  assert.deepStrictEqual(run([open, step('dates'), field('jean.dupont@example.test'), field('none'), { type: 'leave' }]).fired, [{ step: 'dates', field: 'none' }]);
});

test('an unknown step is ignored (rule 6)', () => {
  assert.deepStrictEqual(run([open, step('dates'), step('payment'), { type: 'leave' }]).fired, [{ step: 'dates', field: 'none' }]);
});

const vOpen = { type: 'open', kind: 'voucher' };

test('a voucher form left right after opening fires once at the open step (rule 10)', () => {
  assert.deepStrictEqual(run([vOpen, { type: 'leave' }, { type: 'leave' }]).fired, [{ step: 'open', field: 'none' }]);
});

test('a voucher left after open, ready and details fires once with the last field (rule 10)', () => {
  const { fired } = run([vOpen, field('amount'), step('ready'), field('recipient'), step('details'), field('email'), { type: 'leave' }]);
  assert.deepStrictEqual(fired, [{ step: 'details', field: 'email' }]);
});

test('a voucher that went to the payment page never fires (rule 10)', () => {
  assert.deepStrictEqual(run([vOpen, step('ready'), step('details'), { type: 'done' }, { type: 'leave' }]).fired, []);
});

test('switching campaign starts a new count (rule 10)', () => {
  const a = run([vOpen, step('ready'), field('amount')]);
  const b = run([vOpen, { type: 'leave' }], a.state);
  assert.deepStrictEqual(b.fired, [{ step: 'open', field: 'none' }]);
});

test('a booking step does not move a voucher (rule 10)', () => {
  assert.deepStrictEqual(run([vOpen, step('step2'), { type: 'leave' }]).fired, [{ step: 'open', field: 'none' }]);
});
