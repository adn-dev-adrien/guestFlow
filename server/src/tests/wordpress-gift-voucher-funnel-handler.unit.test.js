/**
 * specs/site/site-analytics-finer-measurement.md rule 10 + specs/site/site-gift-voucher.md (the amount is
 * judged once typed): the funnel's focus handler must not share the name of the `touched` flag of `buildForm`.
 * Both were `var touched` in one function scope, so for a campaign the flag became a (truthy) function: the
 * empty-amount error showed on arrival and the Safari click listener threw once the visitor had typed.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking', 'blocks', 'gift-voucher', 'view.js'), 'utf8');

test('rule 10: `touched` is declared once, as the amount flag, and never called', () => {
  assert.strictEqual((SRC.match(/\bvar touched\b/g) || []).length, 1);
  assert.match(SRC, /var touched = false;/);
  assert.doesNotMatch(SRC, /\btouched\(/);
  assert.doesNotMatch(SRC, /addEventListener\('focusin', touched\)/);
});

test('rule 10: the funnel handler is registered on focusin and on click', () => {
  assert.match(SRC, /var onFunnelTouch = function \(e\)/);
  assert.match(SRC, /addEventListener\('focusin', onFunnelTouch\)/);
  assert.match(SRC, /onFunnelTouch\(e\)/);
});
