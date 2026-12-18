// specs/site/wordpress-connector-lean-pass.md rule 4 — only the four catalogue reads let the browser keep the answer
// (`Cache-Control: private, max-age=300`); availability, terms, the voucher offer and the session resources do not.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROXY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php');
const proxy = fs.readFileSync(PROXY, 'utf8');
const body = (name) => proxy.slice(proxy.indexOf(`function ${name}(`), proxy.indexOf('\n    }\n', proxy.indexOf(`function ${name}(`)));

test('the four catalogue reads pass the browser age to proxy_get', () => {
  expect(proxy).toMatch(/CATALOGUE_BROWSER_AGE = 300;/);
  ['get_properties', 'get_property', 'get_options', 'get_resources'].forEach((name) => {
    expect(body(name), name).toMatch(/proxy_get\([^\n]*, self::CATALOGUE_BROWSER_AGE\);/);
  });
});

test('availability, terms, the voucher offer and the session resources do not', () => {
  ['get_availability', 'get_terms', 'get_voucher_offer', 'get_session_resources'].forEach((name) => {
    expect(body(name), name).not.toContain('CATALOGUE_BROWSER_AGE');
  });
});

test('the header is private, five minutes, and only on a fresh or cached read, never on a stale or failed one', () => {
  const read = body('read_response');
  expect(read).toContain("'private, max-age=' . $browserAge");
  const get = body('proxy_get');
  expect(get.match(/read_response\(/g)).toHaveLength(2);
  expect(get).toContain('new WP_REST_Response($stale, 200)');
});
