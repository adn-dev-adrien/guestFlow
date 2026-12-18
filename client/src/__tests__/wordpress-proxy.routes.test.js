// specs/site/wordpress-connector-lean-pass.md rule 8 — the proxy is the site's trust boundary and no PHP runs here: the route table
// of class-gf-rest-proxy.php is compared, as text, with the list frozen from the hand-written proxy it replaced
// (wordpressProxyRoutes.frozen.json: method, pattern, permission, upstream path, forwarded fields with their casts, TTL, headers).
// A swapped permission, a lost field or a wrong upstream path turns this red; a PHP runtime error is what `php -l` in ci lite and the manual checklist cover.
import frozen from './wordpressProxyRoutes.frozen.json';
import { fingerprint, phpFunction, proxySource, tableRoutes } from './wordpressProxyRoutes';

const php = proxySource();
const key = (e) => `${e.route} ${e.method}`;
const byKey = (list) => [...list].sort((a, b) => key(a).localeCompare(key(b)));
const dedicated = (e) => e.kind === 'own';

test('rule 8: the table serves exactly the 31 frozen routes — method, pattern, permission, upstream, fields, TTL, headers', () => {
  const strip = ({ sha, contains, ...rest }) => rest;
  expect(byKey(tableRoutes(php)).map(strip)).toEqual(byKey(frozen.routes).map(strip));
  expect(frozen.routes).toHaveLength(31);
});

test('rule 8: the table is the only place a route is registered', () => {
  expect(php.match(/register_rest_route\(/g)).toHaveLength(1);
});

test('rule 8: a dedicated handler is the one frozen — unchanged text, or the strings it must still say', () => {
  frozen.routes.filter(dedicated).forEach((e) => {
    const body = phpFunction(php, e.handler);
    if (e.sha) expect(fingerprint(body), e.handler).toBe(e.sha);
    (e.contains || []).forEach((text) => expect(body, `${e.handler} says ${text}`).toContain(text));
  });
  frozen.relayBinary.forEach((text) => expect(php).toContain(text));
});

test('rule 8: the helpers that decide what a browser may send upstream are unchanged', () => {
  Object.entries(frozen.helpers).forEach(([name, sha]) => expect(fingerprint(phpFunction(php, name)), name).toBe(sha));
});

test('rule 8: every write needs the nonce, but the price, the offer price and the reads of the public site', () => {
  const open = tableRoutes(php).filter((e) => e.permission === 'public' && e.method !== 'GET').map(key).sort();
  expect(open).toEqual(['/gift-vouchers/offer/price POST', '/quote POST']);
});
