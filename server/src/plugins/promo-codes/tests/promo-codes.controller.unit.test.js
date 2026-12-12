// specs/site/promo-codes.md rules 1-4, 15-16 — the back-office API: list, create with field refusals, frozen fields once used, delete only while unused, uses.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, sample } = require('./fixtures');
const { createController } = require('../controller');

function setup(options) {
  const env = build(options);
  const controller = createController({ model: env.model, clock: () => ({ ...env.clock }), declared: () => env.targets });
  const call = (name, { params = {}, body = {} } = {}) => {
    const out = { status: 200, body: null };
    const res = { status(code) { out.status = code; return res; }, json(payload) { out.body = payload; return res; } };
    controller[name]({ params, body }, res);
    return out;
  };
  return { ...env, call };
}

test('rule 1 — a code is created upper-case, and a refusal names the field and the server\'s sentence', () => {
  const { call } = setup();
  const created = call('create', { body: { ...sample(), code: ' noel25 ' } });
  assert.equal(created.status, 201);
  assert.equal(created.body.code.code, 'NOEL25');
  assert.equal(created.body.code.state, 'active');
  const refused = call('create', { body: { ...sample(), code: 'ab', value: 95 } });
  assert.equal(refused.status, 400);
  assert.deepEqual(refused.body.errors.map((e) => e.field), ['code', 'value']);
  const duplicate = call('create', { body: sample({ code: 'noel25' }) });
  assert.deepEqual(duplicate.body.errors, [{ field: 'code', message: 'Ce code existe déjà.' }]);
  const unknown = call('create', { body: sample({ code: 'OTHER', targets: [{ kind: 'spa', items: 'all' }] }) });
  assert.equal(unknown.body.errors[0].field, 'targets');
});

test('rule 15 — the list says the state, the uses, the discount granted and the targets in words', () => {
  const { call, model, provider } = setup();
  const { body: { code } } = call('create', { body: sample({ maxUses: 50, targets: [{ kind: 'lodging', items: [1, 2] }] }) });
  provider.hold({ kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 10000, ref: 'lodging:1' });
  provider.hold({ kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 20000, ref: 'lodging:2' });
  provider.release('lodging:2', 'refused');
  const listed = call('list').body.codes[0];
  assert.equal(listed.id, code.id);
  assert.deepEqual(listed.targetWords, ['Séjours : Gîte · Bains']);
  assert.equal(listed.used, 1);
  assert.equal(listed.discountCents, 1500, 'a released use grants nothing');
  assert.equal(listed.stateLabel, 'Actif');
  assert.equal(listed.deletable, false);
  assert.ok(model.find(code.id));
  assert.deepEqual(call('create', { body: sample({ code: 'ALLOFIT' }) }).body.code.targetWords, ['Séjours : tous']);
});

test('rule 4 — once used the frozen fields are refused with the field named; the end, the cap, the note and the switch stay editable; delete only while unused', () => {
  const { call, provider } = setup();
  const { body: { code } } = call('create', { body: sample({ maxUses: 5 }) });
  const unusedEdit = call('update', { params: { id: code.id }, body: sample({ value: 20, maxUses: 5 }) });
  assert.equal(unusedEdit.status, 200, 'a code with no use is fully editable');
  provider.hold({ kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 10000, ref: 'lodging:1' });
  const frozen = call('update', { params: { id: code.id }, body: sample({ value: 10, maxUses: 5 }) });
  assert.equal(frozen.status, 400);
  assert.deepEqual(frozen.body.errors.map((e) => e.field), ['value']);
  assert.match(frozen.body.errors[0].message, /ne change plus/);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  const fine = call('update', { params: { id: code.id }, body: sample({ value: 20, endsAt: '2027-01-31 23:59', maxUses: 9, note: 'Prolongé' }) });
  assert.equal(fine.status, 200);
  assert.equal(fine.body.code.maxUses, 9);
  const off = call('update', { params: { id: code.id }, body: { disabled: true } });
  assert.equal(off.body.code.state, 'disabled');
  assert.equal(call('update', { params: { id: code.id }, body: { disabled: false } }).body.code.state, 'active');
  const refusedDelete = call('remove', { params: { id: code.id } });
  assert.equal(refusedDelete.status, 409);
  const other = call('create', { body: sample({ code: 'FRESH' }) }).body.code;
  assert.equal(call('remove', { params: { id: other.id } }).status, 200);
  assert.equal(call('remove', { params: { id: other.id } }).status, 404);
});

test('rule 16 — the uses of a code: when, what, which state, the discount, the subject to link to', () => {
  const { call, provider } = setup();
  const { body: { code } } = call('create', { body: sample() });
  provider.hold({
    kind: 'lodging', itemIds: [1], code: 'NOEL25', baseCents: 10000, ref: 'lodging:7', subject: { label: 'Devis D-7', clientName: 'Claire Martin', path: '/devis/7' },
  });
  provider.confirm('lodging:7', { label: 'Réservation 22412', path: '/reservations/22412' });
  const { body } = call('uses', { params: { id: code.id } });
  assert.equal(body.code, 'NOEL25');
  assert.deepEqual(body.uses.map((u) => [u.kind, u.state, u.discountCents, u.subject.label, u.subject.clientName, u.subject.path]), [['lodging', 'confirmed', 1500, 'Réservation 22412', 'Claire Martin', '/reservations/22412']]);
  assert.equal(call('uses', { params: { id: 999 } }).status, 404);
});

test('rule 1 — « Générer » and the products a code may name (read from the live sellers)', () => {
  const { call } = setup();
  assert.match(call('generate').body.code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.deepEqual(call('targets').body.targets, [{ kind: 'lodging', label: 'Séjours', items: [{ id: 1, label: 'Gîte' }, { id: 2, label: 'Bains' }] }]);
});
