// specs/accounting/accountant-accounting-export.md rule 41 (round 4 third pass of loop 2, 2026-12-10: accounting-export-e6) — the drinks account of the plan is labelled « Boissons »
// in the « Ventes » group, never shown as its raw key, and carries no empty « Par défaut : » line.
import { PLAN_LABELS, accountGroupsFor } from '../accountGroups';

const row = (key, value = '70600000') => ({ key, value, default: value });

test('e6 — the plan key of the drinks account has a label', () => {
  expect(PLAN_LABELS.drinksRevenueAccount).toBe('Boissons');
});

test('e6 — the drinks account sits in « Ventes », labelled, without an empty « Par défaut » line', () => {
  const groups = accountGroupsFor([row('accommodationAccount'), { key: 'drinksRevenueAccount', value: '', default: '' }]);
  const sales = groups.find((g) => g.key === 'sales');
  const drinks = sales.fields.find((f) => f.key === 'drinksRevenueAccount');
  expect(drinks.label).toBe('Boissons');
  expect(drinks.helper || '').not.toMatch(/Par défaut/);
});

test('e6 — an unknown plan row with no default shows no « Par défaut : » line either', () => {
  const groups = accountGroupsFor([row('accommodationAccount'), { key: 'futureAccount', value: '', default: '' }]);
  const field = groups[0].fields.find((f) => f.key === 'futureAccount');
  expect(field.helper).toBeUndefined();
});
