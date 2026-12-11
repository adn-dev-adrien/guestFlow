// specs/resources/resource-ignition-and-session-push.md rule 15 — `ignitionReminderTime`: HH:MM between 08:00 and 23:59, default 20:00,
// anything else refused « Heure du rappel : entre 08:00 et 23:59. »

const test = require('node:test');
const assert = require('node:assert/strict');

const { SETTINGS, ignitionReminderTimeOf, validateReminderTime } = require('../settings');

const REFUSAL = 'Heure du rappel : entre 08:00 et 23:59.';
const declared = SETTINGS.find((s) => s.key === 'ignitionReminderTime');

test('the plugin declares the setting with 20:00 as its default', () => {
  assert.ok(declared);
  assert.equal(declared.default, '20:00');
  assert.equal(declared.validate, validateReminderTime);
});

test('accepted: the bounds and any time between them', () => {
  ['08:00', '08:01', '12:30', '20:00', '23:00', '23:59'].forEach((value) => assert.equal(validateReminderTime(value), null, value));
});

test('refused: before 08:00, a minute out of range, a malformed or an empty value', () => {
  ['07:59', '00:00', '03:15', '24:00', '23:60', '8:00', '20h00', '20:0', '20:00:00', 'soir', '', ' ', null, undefined].forEach((value) => {
    assert.equal(validateReminderTime(value), REFUSAL, String(value));
  });
});

test('the push reads the stored time, and the default when the stored one is unusable', () => {
  const stored = (value) => ({ get: () => value });
  assert.equal(ignitionReminderTimeOf(stored('21:15')), '21:15');
  assert.equal(ignitionReminderTimeOf(stored('')), '20:00');
  assert.equal(ignitionReminderTimeOf(stored('06:00')), '20:00');
  assert.equal(ignitionReminderTimeOf(stored(undefined)), '20:00');
});
