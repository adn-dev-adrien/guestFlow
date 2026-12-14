// specs/accounting/platform-monthly-nights-and-revenue.md §4.3 — « Plateformes par mois » asks `exercice`, `logement` and `rang`, empty ones left out.
import { vi } from 'vitest';
import { financeApi } from '../services/financeApi';

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }))); });
afterEach(() => { vi.unstubAllGlobals(); });

test('rule 1: getPlatformsMonthly passes the exercise, the logement and the ranking size through', async () => {
  await financeApi.getPlatformsMonthly({ exercice: '', logement: '', rang: '2' });
  expect(fetch.mock.calls[0][0]).toBe('/api/finance/platforms-monthly?rang=2');
  await financeApi.getPlatformsMonthly({ exercice: 2026, logement: 3, rang: 'all' });
  expect(fetch.mock.calls[1][0]).toBe('/api/finance/platforms-monthly?exercice=2026&logement=3&rang=all');
});
