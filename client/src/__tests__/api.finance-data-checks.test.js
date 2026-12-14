// specs/accounting/finance-data-checks.md §3 rule 10 — the « À vérifier » read sends the exercise and the logement, nothing empty.
import { vi } from 'vitest';
import { financeApi } from '../services/financeApi';

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }))); });
afterEach(() => { vi.unstubAllGlobals(); });

test('rule 10: getFinanceDataChecks asks /finance/data-checks with the exercise and the logement', async () => {
  await financeApi.getFinanceDataChecks({ fiscalYear: 2026, propertyId: 3 });
  expect(fetch.mock.calls[0][0]).toBe('/api/finance/data-checks?fiscalYear=2026&propertyId=3');
  await financeApi.getFinanceDataChecks({ fiscalYear: 2026, propertyId: '' });
  expect(fetch.mock.calls[1][0]).toBe('/api/finance/data-checks?fiscalYear=2026');
  await financeApi.getFinanceDataChecks();
  expect(fetch.mock.calls[2][0]).toBe('/api/finance/data-checks?');
});
