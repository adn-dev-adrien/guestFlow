// specs/tech/ci-lite-local-proof.md rule 10 (4) — `ci lite` runs `php -l` on the WordPress connector's PHP, before the proof check.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', '.github', 'workflows', 'ci-lite.yml'), 'utf8');

test('ci-lite-local-proof rule 10, wordpress-connector-lean-pass rule 9: a step runs php -l on every PHP file of integrations/wordpress, before the proof check', () => {
  const lint = text.indexOf("find integrations/wordpress -name '*.php'");
  assert.ok(lint !== -1 && /xargs -0 -n1 php -l/.test(text));
  assert.ok(lint < text.indexOf('check-local-proof.mjs'));
  assert.doesNotMatch(text, /self-hosted/);
});
