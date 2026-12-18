// specs/site/wordpress-connector-lean-pass.md rule 4 — only the four catalogue reads let the browser keep the answer
// (`Cache-Control: private, max-age=300`); availability, terms, the voucher offer and the session resources do not.
import { phpFunction, proxySource, tableRoutes } from './wordpressProxyRoutes';

const proxy = proxySource();
const reads = tableRoutes(proxy).filter((e) => e.kind === 'read');

test('only the four catalogue reads carry a browser age, five minutes', () => {
  expect(reads.filter((e) => e.browserAge).map((e) => e.upstream).sort()).toEqual(['/properties', '/properties/{id}', '/properties/{id}/options', '/properties/{id}/resources']);
  reads.filter((e) => e.browserAge).forEach((e) => expect(e.browserAge, e.upstream).toBe(300));
});

test('availability, terms, the voucher offer and the session resources carry none', () => {
  expect(reads.filter((e) => !e.browserAge).map((e) => e.upstream).sort()).toEqual(['/gift-vouchers/offer', '/properties/{id}/availability', '/sessions/resources', '/terms']);
});

test('the header is private, five minutes, and only on a fresh or cached read, never on a stale or failed one', () => {
  const read = phpFunction(proxy, 'read_response');
  expect(read).toContain("'private, max-age=' . $browserAge");
  const get = phpFunction(proxy, 'proxy_get');
  expect(get).toContain("$read['source'] === 'stale' ? 0 : $browserAge");
});
