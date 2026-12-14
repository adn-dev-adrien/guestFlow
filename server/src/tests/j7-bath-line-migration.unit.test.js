// specs/emails/guest-email-sequence.md rule 38 (loop R2, RR2-18) — the J-7 reminder never calls the bath session « offerte » / « complimentary »: the shipped default is clean.
const test = require('node:test');
const assert = require('node:assert/strict');

const sequence = require('../domains/emails/utils/guestEmailSequenceTemplates');

test('the shipped J-7 default never says offerte / complimentary', () => {
  assert.doesNotMatch(sequence.J7_BODY, /offert/i);
  assert.doesNotMatch(sequence.J7_BODY_EN, /complimentary/i);
});
