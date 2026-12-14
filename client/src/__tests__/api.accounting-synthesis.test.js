// specs/accounting/accounting-synthesis.md §3 rules 1 and 48, §4.3 — the client asks the synthesis with the period it was given,
// nothing more: the server judges every key.
import { vi } from 'vitest';
import { financeApi } from '../services/financeApi';

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }))); });
afterEach(() => { vi.unstubAllGlobals(); });

test('rule 1: the period and its keys travel as given, empty ones left out', async () => {
  await financeApi.getAccountingSynthesis();
  expect(fetch.mock.calls.at(-1)[0]).toBe('/api/accounting/synthesis');
  await financeApi.getAccountingSynthesis({ period: 'quarter', quarter: '2026-Q3', month: '' });
  expect(fetch.mock.calls.at(-1)[0]).toBe('/api/accounting/synthesis?period=quarter&quarter=2026-Q3');
  await financeApi.getAccountingSynthesis({ period: 'custom', from: '2026-01-01', to: '2026-03-31', fiscalYear: null }); // date-literal-ok: query text the client forwards, compared with nothing
  expect(fetch.mock.calls.at(-1)[0]).toBe('/api/accounting/synthesis?period=custom&from=2026-01-01&to=2026-03-31');
  await financeApi.getAccountingSynthesis({ period: 'fy', fiscalYear: 2026 });
  expect(fetch.mock.calls.at(-1)[0]).toBe('/api/accounting/synthesis?period=fy&fiscalYear=2026');
});

test('rule 48: the app\'s CSV download says it is the app\'s, so the server stamps the last export', async () => {
  fetch.mockResolvedValueOnce({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['x'])) });
  await financeApi.downloadAccountingSalesCsv(8, 2099);
  expect(fetch.mock.calls.at(-1)[0]).toBe('/api/accounting/sales.csv?month=8&year=2099');
  expect(fetch.mock.calls.at(-1)[1].headers).toEqual({ 'X-GuestFlow-Download': '1' });
});
