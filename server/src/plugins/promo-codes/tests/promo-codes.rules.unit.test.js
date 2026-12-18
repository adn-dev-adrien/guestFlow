// specs/site/promo-codes.md rules 1-4, 7-8 — the code, its window, its amount, its refusal sentences.
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../rules');

// date-literal-ok: the suite runs on its own injected clock, never the real today
const CLOCK = { today: '2026-12-12', nowTime: '10:00' };
const base = (over = {}) => ({
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  code: ' noel25 ', mode: 'percent', value: 15, startsAt: '2026-12-01 00:00', endsAt: '2026-12-31 23:59', maxUses: '', note: ' Newsletter ', targets: [{ kind: 'lodging', items: 'all' }], ...over,
});
const fieldsOf = (result) => result.errors.map((e) => e.field);

test('rule 1 — the code is normalised to upper case and trimmed, 3-20 characters of letters, digits and dashes', () => {
  const ok = rules.validateCode(base(), { clock: CLOCK });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.code, 'NOEL25');
  assert.equal(ok.value.note, 'Newsletter');
  assert.equal(ok.value.maxUses, null);
  for (const bad of ['ab', 'A'.repeat(21), 'NO EL', 'NOËL', '', null, 12]) assert.deepEqual(fieldsOf(rules.validateCode(base({ code: bad }), { clock: CLOCK })), ['code'], String(bad));
  assert.equal(rules.validateCode(base({ code: 'a-b' }), { clock: CLOCK }).ok, true);
});

test('rule 1 — a percentage is 0 < v <= 90 with two decimals at most; an amount is 0 < v <= 10 000 € to the cent', () => {
  for (const value of [0, -1, 90.01, 91, 12.345, 'abc', null]) assert.deepEqual(fieldsOf(rules.validateCode(base({ value }), { clock: CLOCK })), ['value'], String(value));
  assert.equal(rules.validateCode(base({ value: '12,5' }), { clock: CLOCK }).value.value, 12.5);
  assert.equal(rules.validateCode(base({ value: 90 }), { clock: CLOCK }).ok, true);
  assert.equal(rules.validateCode(base({ mode: 'amount', value: 10000 }), { clock: CLOCK }).ok, true);
  assert.deepEqual(fieldsOf(rules.validateCode(base({ mode: 'amount', value: 10000.01 }), { clock: CLOCK })), ['value']);
  assert.deepEqual(fieldsOf(rules.validateCode(base({ mode: 'weird' }), { clock: CLOCK })), ['mode']);
});

test('rule 1 — the window: real wall-clock dates, start before end, the end not in the past, the start may be', () => {
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.deepEqual(fieldsOf(rules.validateCode(base({ startsAt: '2026-12-31 23:59', endsAt: '2026-12-01 00:00' }), { clock: CLOCK })), ['endsAt']);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.deepEqual(fieldsOf(rules.validateCode(base({ startsAt: '2026-11-01 00:00', endsAt: '2026-12-12 09:59' }), { clock: CLOCK })), ['endsAt']);
  assert.equal(rules.validateCode(base({ startsAt: '2020-01-01 00:00' }), { clock: CLOCK }).ok, true, 'a start in the past is immediate');
  assert.deepEqual(fieldsOf(rules.validateCode(base({ startsAt: '2026-02-30 10:00' }), { clock: CLOCK })), ['startsAt']);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.deepEqual(fieldsOf(rules.validateCode(base({ endsAt: '2026-12-31' }), { clock: CLOCK })), ['endsAt']);
});

test('rule 1 — maxUses is empty (unlimited) or an integer of 1 at least', () => {
  assert.equal(rules.validateCode(base({ maxUses: '50' }), { clock: CLOCK }).value.maxUses, 50);
  for (const maxUses of [0, -2, 1.5, 'x']) assert.deepEqual(fieldsOf(rules.validateCode(base({ maxUses }), { clock: CLOCK })), ['maxUses'], String(maxUses));
});

test('rule 2 — at least one kind, each kind once, a selection is never empty, ids are numbers', () => {
  assert.deepEqual(fieldsOf(rules.validateCode(base({ targets: [] }), { clock: CLOCK })), ['targets']);
  assert.deepEqual(fieldsOf(rules.validateCode(base({ targets: [{ kind: 'lodging' }, { kind: 'lodging' }] }), { clock: CLOCK })), ['targets']);
  assert.deepEqual(fieldsOf(rules.validateCode(base({ targets: [{ kind: 'lodging', items: [] }] }), { clock: CLOCK })), ['targets']);
  const ok = rules.validateCode(base({ targets: [{ kind: 'lodging', items: ['3', 1, 3] }, { kind: 'session', items: 'all' }] }), { clock: CLOCK });
  assert.deepEqual(ok.value.targets, [{ kind: 'lodging', items: [1, 3] }, { kind: 'session', items: 'all' }]);
});

test('rule 4 — once used, the code, the mode, the value, the start and the targets are frozen; the end, the cap and the note stay editable', () => {
  const stored = { ...base(), code: 'NOEL25', note: '', maxUses: 10 };
  const edit = (over) => rules.validateCode(base({ code: 'NOEL25', maxUses: 10, ...over }), { clock: CLOCK, existing: stored, uses: 3 });
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(edit({ endsAt: '2027-01-15 00:00', note: 'x', maxUses: 20 }).ok, true);
  assert.deepEqual(fieldsOf(edit({ value: 20 })), ['value']);
  assert.deepEqual(fieldsOf(edit({ mode: 'amount' })), ['mode']);
  assert.deepEqual(fieldsOf(edit({ code: 'AUTRE' })), ['code']);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.deepEqual(fieldsOf(edit({ startsAt: '2026-12-05 00:00' })), ['startsAt']);
  assert.deepEqual(fieldsOf(edit({ targets: [{ kind: 'session', items: 'all' }] })), ['targets']);
  const lowered = edit({ maxUses: 2 });
  assert.deepEqual(fieldsOf(lowered), ['maxUses']);
  assert.match(lowered.errors[0].message, /3 au moins/);
  const unused = rules.validateCode(base({ code: 'AUTRE', value: 20 }), { clock: CLOCK, existing: stored, uses: 0 });
  assert.equal(unused.ok, true, 'a code with no use is fully editable');
});

test('rule 3 — the state comes from the clock, the uses and the switch', () => {
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  const code = { startsAt: '2026-12-20 09:00', endsAt: '2026-12-31 23:59', maxUses: 2, disabled: 0 };
  assert.equal(rules.stateOf(code, CLOCK, 0), 'upcoming');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.stateOf(code, { today: '2026-12-20', nowTime: '08:59' }, 0), 'upcoming');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.stateOf(code, { today: '2026-12-20', nowTime: '09:00' }, 0), 'active');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.stateOf(code, { today: '2026-12-25', nowTime: '09:00' }, 2), 'exhausted');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.stateOf(code, { today: '2026-12-31', nowTime: '23:59' }, 0), 'ended');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.stateOf({ ...code, disabled: 1 }, { today: '2026-12-25', nowTime: '09:00' }, 0), 'disabled');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.stateOf({ ...code, maxUses: null }, { today: '2026-12-25', nowTime: '09:00' }, 9999), 'active');
});

test('rule 8 — a percentage is rounded half up to the cent; an amount is capped at the base (the purchase is then free)', () => {
  assert.equal(rules.discountOf({ mode: 'percent', value: 15 }, 10000), 1500);
  assert.equal(rules.discountOf({ mode: 'percent', value: 12.5 }, 1001), 125, '125.125 → 125');
  assert.equal(rules.discountOf({ mode: 'percent', value: 10 }, 1005), 101, '100.5 → 101 half up');
  assert.equal(rules.discountOf({ mode: 'percent', value: 90 }, 1), 1, '0.9 → 1');
  assert.equal(rules.discountOf({ mode: 'amount', value: 20 }, 10000), 2000);
  assert.equal(rules.discountOf({ mode: 'amount', value: 200 }, 6500), 6500, 'capped at the base');
  assert.equal(rules.discountOf({ mode: 'amount', value: 20 }, 0), 0);
});

test('rule 8 — the lines read « Code NOEL25 » and, for a percentage, its rate; English drops the space', () => {
  assert.equal(rules.labelOf({ code: 'NOEL25' }), 'Code NOEL25');
  assert.equal(rules.displayLabelOf({ code: 'NOEL25', mode: 'percent', value: 15 }, 'fr'), 'Code NOEL25 (−15 %)');
  assert.equal(rules.displayLabelOf({ code: 'NOEL25', mode: 'percent', value: 7.5 }, 'en'), 'Code NOEL25 (−7.5%)');
  assert.equal(rules.displayLabelOf({ code: 'NOEL25', mode: 'amount', value: 20 }, 'fr'), 'Code NOEL25');
});

test('rule 7 — the refusals are bilingual and say what is wrong', () => {
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.refusalOf('upcoming', { startsAt: '2026-12-20 09:00' }).message, 'Ce code sera valable à partir du 20/12 à 9 h.');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  assert.equal(rules.refusalOf('upcoming', { startsAt: '2026-12-20 09:30', lang: 'en' }).message, 'This code will be valid from 20/12 at 9:30.');
  assert.equal(rules.refusalOf('product', { kind: 'lodging' }).message, 'Ce code ne s’applique pas à ce logement.');
  assert.equal(rules.refusalOf('product', { kind: 'voucher' }).message, 'Ce code ne s’applique pas à ce bon.');
  assert.equal(rules.refusalOf('product', { kind: 'session', lang: 'en' }).message, 'This code does not apply to this session.');
  assert.equal(rules.refusalOf('unavailable').code, 'PROMO_UNAVAILABLE');
  assert.equal(rules.refusalOf('tries').status, 429);
  assert.equal(rules.refusalOf('tries').message, 'Trop d’essais, réessayez dans quelques minutes.');
  assert.equal(rules.refusalOf('unknown', { lang: 'en' }).message, 'This code is not valid.');
});

test('rule 1 — « Générer » proposes 8 characters without look-alikes', () => {
  for (let i = 0; i < 50; i += 1) {
    const code = rules.generateCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.ok(rules.CODE_PATTERN.test(code));
  }
});

test('rule 1 — « Générer » never draws from Math.random (a code is unguessable)', () => {
  const original = Math.random;
  Math.random = () => { throw new Error('Math.random called'); };
  try { assert.match(rules.generateCode(), /^[A-HJ-NP-Z2-9]{8}$/); } finally { Math.random = original; }
});
