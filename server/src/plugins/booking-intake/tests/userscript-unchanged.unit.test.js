// specs/platforms/airbnb-contact-userscript.md rule 2 — the move of the carrier into the SDK leaves Booking's generated
// script byte-identical: no Booking operator reinstalls anything.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { buildUserscript } = require('../userscript');

test('specs/platforms/airbnb-contact-userscript.md rule 2: Booking’s userscript equals the one generated before the move', () => {
  const expected = fs.readFileSync(path.join(__dirname, 'fixtures', 'userscript.snapshot.js'), 'utf8');
  assert.equal(buildUserscript({ publicUrl: 'https://guestflow.example.org/', secret: 'abc-123_XYZ' }), expected);
});
