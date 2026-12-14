// specs/emails/guest-email-sequence.md rule 33 (removed 2026-09-28) — the shipped templates carry no
// `{{lostItemsParagraph}}` line.
const test = require('node:test');
const assert = require('node:assert/strict');

const { J1_BODY, J1_BODY_EN } = require('../domains/emails/utils/guestEmailSequenceTemplates');

test('the shipped J+1 bodies no longer quote the lost items', () => {
  assert.ok(!J1_BODY.includes('lostItems'));
  assert.ok(!J1_BODY_EN.includes('lostItems'));
  assert.ok(!/\n\n\n/.test(J1_BODY));
});
