// specs/accounting/sale-invoice-billing-address.md rule 2, specs/resources/session-booking-billing-address.md rule 7a — the WordPress proxy relays
// `billing` to the three routes that read it (voucher order, voucher use confirm, session confirm), strings of the five known keys only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROXY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php');

test('the proxy forwards billing to the voucher order, the voucher use confirm and the session confirm', () => {
  const proxy = fs.readFileSync(PROXY, 'utf8');
  const body = (name) => proxy.slice(proxy.indexOf(`function ${name}(`), proxy.indexOf('\n    }\n', proxy.indexOf(`function ${name}(`)));
  ['post_voucher_order', 'post_voucher_use_confirm', 'post_session_confirm'].forEach((name) => expect(body(name)).toMatch(/'billing'\s*=> 'billing'/));
  const fields = body('voucher_fields');
  expect(fields).toMatch(/\$type === 'billing' && is_array/);
  expect(fields).toContain("array_flip(['name', 'street', 'postcode', 'city', 'country'])");
});
