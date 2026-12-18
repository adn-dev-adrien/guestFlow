// specs/site/wordpress-plugin.md rule 5 — the availability route bounds `from`/`to` before they become a cache key. PHP is not executed in CI:
// this pins the source of the proxy and of the calendar block.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const connector = path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking');
const proxy = fs.readFileSync(path.join(connector, 'includes', 'class-gf-rest-proxy.php'), 'utf8');
const calendar = fs.readFileSync(path.join(connector, 'blocks', 'calendar', 'view.js'), 'utf8');

test('rule 5 — only the availability route is windowed, and the window is checked before the cache is read', () => {
  const windowed = proxy.split('\n').filter((l) => l.includes("'window' => true"));
  assert.equal(windowed.length, 1);
  assert.match(windowed[0], /\/properties\/\{id\}\/availability/);
  const forward = proxy.slice(proxy.indexOf('private function forward'), proxy.indexOf('// ----- dedicated handlers'));
  assert.ok(forward.indexOf('availability_window($query)') < forward.indexOf('proxy_get('), 'the window comes first');
  assert.match(forward, /availability_window\(\$query\);\s+if \(\$query === null\) \{\s+return new WP_REST_Response\(\['error' => \['code' => 'VALIDATION_FAILED'\]\], 400\)/);
});

test('rule 5 — a real date, a floor, a ceiling of 36 months', () => {
  const body = proxy.slice(proxy.indexOf('private function availability_window'), proxy.indexOf('// ----- dedicated handlers'));
  assert.match(body, /createFromFormat\('!Y-m-d'/);
  assert.match(body, /format\('Y-m-d'\) !== \$query\[\$name\]/);
  assert.match(body, /modify\('-1 day'\)->modify\('first day of this month'\)/);
  assert.match(body, /modify\('\+36 months'\)/);
  assert.match(body, /min\(\$dates\['to'\], \$ceiling\)/);
});

test('rule 5 — the calendar never asks for a month before the current one', () => {
  assert.match(calendar, /prev >= addMonths\(new Date\(\), 0\)/);
});
