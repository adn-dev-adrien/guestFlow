/**
 * specs/site/wordpress-connector-lean-pass.md rule 10 — nothing the browser sends in a body, a form or a query string may rebuild an upstream path:
 * a route group is read with `get_url_params()`, never with the merged `$request['…']`.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const proxy = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking', 'includes', 'class-gf-rest-proxy.php'), 'utf8');

test('wordpress-connector-lean-pass rule 10 — no upstream path is built from the merged `$request[ref]`', () => {
  assert.doesNotMatch(proxy, /\$request\[\s*'ref'\s*\]/);
  assert.match(proxy, /get_url_params\(\)\['ref'\]/);
});

test('wordpress-connector-lean-pass rule 10 — every other `$request[…]` read is an int cast or a rawurlencoded slug', () => {
  const reads = proxy.split('\n').filter((l) => /\$request\[/.test(l));
  reads.forEach((l) => assert.match(l, /\(int\)\s*\$request\[|\(string\)\s*\$request\['slug'\]/, l.trim()));
});
