// specs/emails/guest-email-texts-made-simple.md rule 43 (loop R14, 2026-11-28) — the server says which templates leave on an action (`when.event`), so the editor words « Automatique »
// with the moment's sentence instead of « à 08:00, à sa date ».
const test = require('node:test');
const assert = require('node:assert/strict');

const { templateWhen } = require('../domains/emails/utils/templateWhen');
const { EVENT_TRIGGERED_STABLE_KEYS } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

test('rule 43: every event-triggered template is flagged, the date-driven ones are not', () => {
  EVENT_TRIGGERED_STABLE_KEYS.forEach((stableKey) => assert.equal(templateWhen({ stableKey, dayOffset: 0 }).event, true, stableKey));
  assert.equal(templateWhen({ stableKey: 'balance_received', dayOffset: 0 }).sentence, 'Envoyé quand le solde est payé en ligne');
  ['arrival_reminder_7d', 'arrival_reminder_1d', 'guest_thanks_j1', 'season_new_year'].forEach((stableKey) => assert.equal(templateWhen({ stableKey, dayOffset: -2 }).event, false, stableKey));
  assert.equal(templateWhen({ stableKey: null, dayOffset: -2, anchor: 'start' }).event, false);
});
