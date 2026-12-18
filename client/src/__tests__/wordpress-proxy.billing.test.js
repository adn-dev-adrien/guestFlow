// specs/accounting/sale-invoice-billing-address.md rule 2, specs/resources/session-booking-billing-address.md rule 7a — the WordPress proxy relays
// `billing` to the three routes that read it (voucher order, voucher use confirm, session confirm), strings of the five known keys only.
import { phpFunction, proxySource, tableRoutes } from './wordpressProxyRoutes';

test('the proxy forwards billing to the voucher order, the voucher use confirm and the session confirm', () => {
  const proxy = proxySource();
  const routes = tableRoutes(proxy);
  ['/gift-vouchers/orders', '/gift-vouchers/use/confirm', '/sessions/confirm'].forEach((upstream) => {
    expect(routes.find((e) => e.upstream === upstream && e.method === 'POST').fields.billing, upstream).toBe('billing');
  });
  expect(routes.filter((e) => e.fields && e.fields.billing)).toHaveLength(3);
  const fields = phpFunction(proxy, 'voucher_fields');
  expect(fields).toMatch(/\$type === 'billing' && is_array/);
  expect(fields).toContain("array_flip(['name', 'street', 'postcode', 'city', 'country'])");
});
