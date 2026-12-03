// specs/guest-app/guest-app-arrival-time.md rules 23-26, 38-39 — the words of the staff's push and its channel.
const test = require('node:test');
const assert = require('node:assert/strict');
const { pushOf } = require('../arrivalTime');
const { PUSH_CHANNEL } = require('../controllers/arrivalTimeController');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');

const base = { lodging: 'L’Estiva', name: 'Claire Morel', startDate: '2026-12-05' }; // date-literal-ok: a recorded value or a pure function's input, never compared with today

test('rule 23 — a change names the guest, the day, the hours, the surcharge and how it is settled', () => {
  assert.deepEqual(pushOf({ ...base, from: '16:00', to: '18:00' }), { title: 'Heure d’arrivée — L’Estiva', body: 'Claire Morel · sam. 5 déc. · 16 h → 18 h' });
  assert.match(pushOf({ ...base, from: '16:00', to: '14:00', surchargeCents: 4833, settled: 'card' }).body, /16 h → 14 h · Supplément 48,33\s€ · payé$/);
  assert.match(pushOf({ ...base, from: '16:00', to: '14:00', surchargeCents: 4833, settled: 'note' }).body, /Supplément 48,33\s€ · sur la note$/);
});

test('rule 24 — a first answer equal to the planned hour confirms it; an hour kept with no first answer says nothing of the hour', () => {
  assert.equal(pushOf({ ...base, from: '16:00', to: '16:00', first: true }).body, 'Claire Morel · sam. 5 déc. · Arrivée confirmée à 16 h');
  assert.equal(pushOf({ ...base, from: '16:00', to: '16:00', shifts: [{ start: '17:00', to: '18:00' }] }).body, 'Claire Morel · sam. 5 déc. · Bain 17 h → 18 h');
});

test('rules 38-39 — a moved bath says its hours, a bath that could not move says so', () => {
  const body = pushOf({
    ...base, from: '16:00', to: '18:00', shifts: [{ start: '17:00', to: '18:00' }], unmoved: [{ start: '17:30' }],
  }).body;
  assert.match(body, /Bain 17 h → 18 h · Bain à 17 h 30 non déplacé$/);
});

test('rule 26 — the channel « Heures d’arrivée » is declared by the plugin', () => {
  registry.reset();
  const ctx = createContext('guest-app', {});
  ctx.pushChannel({ key: PUSH_CHANNEL, label: 'Heures d’arrivée' });
  assert.deepEqual(registry.ensure('guest-app').pushChannels.map((c) => c.key), ['guest-arrival-time']);
  registry.reset();
});
