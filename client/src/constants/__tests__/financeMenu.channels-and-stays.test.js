// specs/accounting/finance-channels-and-stays.md rule 11 — « Canaux et séjours » is the third entry of « Suivi financier »
// (menu order 15, right after « Vue générale »), admin only, route `/finance/canaux`; the two former pages have no entry.
import { financeMenu, CHANNELS_AND_STAYS_PATH } from '../financeMenu';
import { ROUTE_ROLES } from '../roles';

test('rule 11 — one entry follows « Vue générale », its route is the dashboard\'s roles', () => {
  const entries = financeMenu([]);
  expect(entries.map((e) => e.label).slice(0, 3)).toEqual(['Vue générale', 'Canaux et séjours', 'Taxe de séjour']);
  const entry = entries.find((e) => e.key === 'channels-and-stays');
  expect(entry.order).toBe(15);
  expect(entry.path).toBe(CHANNELS_AND_STAYS_PATH);
  expect(CHANNELS_AND_STAYS_PATH).toBe('/finance/canaux');
  expect(ROUTE_ROLES[CHANNELS_AND_STAYS_PATH]).toEqual(ROUTE_ROLES['/finance']);
  expect(ROUTE_ROLES['/finance/profil']).toBeUndefined();
  expect(ROUTE_ROLES['/finance/plateformes']).toBeUndefined();
});
