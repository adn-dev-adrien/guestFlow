// specs/guest-app/guest-app-link-email.md rule 9 — the app link mail names the gate only where the lodging keeps its gate tile on.
const test = require('node:test');
const assert = require('node:assert/strict');

test('the stay app context reports the gate only when the lodging keeps its gate tile on', () => {
  const { stayAppEmailContext } = require('../emailContext');
  const { gateOn } = require('../modules');
  assert.equal(stayAppEmailContext({ stayUrl: 'https://s.example/x', gate: true }).flags.hasStayAppGate, true);
  assert.equal(stayAppEmailContext({ stayUrl: 'https://s.example/x', gate: false }).flags.hasStayAppGate, false);
  assert.equal(stayAppEmailContext({ stayUrl: '', gate: true }).flags.hasStayAppGate, false);
  assert.equal(gateOn(null), true);
  assert.equal(gateOn([{ key: 'gate', on: false, order: 0 }]), false);
});
