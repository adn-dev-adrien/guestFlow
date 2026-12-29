// specs/platforms/abritel-mail-intake.md rules 2-5 — the parser reads hostile text in linear time.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAbritelMail } = require('../mailParser');
const { BOOKING_MAIL } = require('./fixtures');

test('a huge run of spaces, digits or lines does not freeze the parser', () => {
  for (const hostile of [' '.repeat(2e5), '1 '.repeat(1e5), '1 111 '.repeat(4e4), 'a\n'.repeat(1e5), '-'.repeat(2e5), 'Paiement du voyageur\n'.repeat(1e4)]) {
    const started = Date.now();
    parseAbritelMail(`${BOOKING_MAIL.replace('2 nuits', `${hostile}\n2 nuits`)}\n${hostile}`);
    parseAbritelMail(hostile);
    assert.ok(Date.now() - started < 1000, hostile.slice(0, 12));
  }
});
