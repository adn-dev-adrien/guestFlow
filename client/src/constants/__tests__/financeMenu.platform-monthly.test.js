// specs/accounting/platform-monthly-nights-and-revenue.md rule 13 — « Plateformes par mois » is the third entry of
// « Suivi financier », after « Profil des séjours », admin only, route `/finance/plateformes`.
import { financeMenu } from '../financeMenu';
import { ROUTE_ROLES } from '../roles';
import { PLATFORM_MONTHLY_PATH } from '../platformMonthly';

test('rule 13 — the menu entry follows « Profil des séjours », its route is the dashboard\'s roles', () => {
  const entries = financeMenu([]);
  expect(entries.map((e) => e.label).slice(0, 3)).toEqual(['Vue générale', 'Profil des séjours', 'Plateformes par mois']);
  const entry = entries.find((e) => e.key === 'platform-monthly');
  expect(entry.order).toBe(17);
  expect(entry.path).toBe(PLATFORM_MONTHLY_PATH);
  expect(PLATFORM_MONTHLY_PATH).toBe('/finance/plateformes');
  expect(ROUTE_ROLES[PLATFORM_MONTHLY_PATH]).toEqual(ROUTE_ROLES['/finance']);
});
