// Shared fixtures for the Meetch client suites (specs/plugins/meetch-cancellation-insurance.md §6) — a sibling
// non-test module, so no suite imports (and re-runs) another.

export const BASE_SETTINGS = {
  environment: 'preprod',
  hasApiKey: false,
  productionApiBase: '',
  productId: '',
  productLabel: '',
  meetchRatePercent: null,
  meetchRateCheckedAt: null,
  marginPoints: null,
  marginVatRate: 20,
  totalPercent: null,
  example: null,
  documentsUrl: '',
  ready: false,
  otherInsurancePlugin: false,
  counters: { pending: 0, failed: 0, active: 0, cancelled: 0 },
};

export const CONFIGURED_SETTINGS = {
  ...BASE_SETTINGS,
  hasApiKey: true,
  productId: 'prod_1',
  productLabel: 'Premium',
  meetchRatePercent: 5,
  meetchRateCheckedAt: '2026-12-18T10:00:00.000Z', // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  marginPoints: 1.5,
  totalPercent: 6.5,
  example: { accommodation: 1000, billed: 65, premium: 50, margin: 15 },
  documentsUrl: 'https://meetch.example/notice.pdf',
  ready: true,
  counters: { pending: 1, failed: 0, active: 3, cancelled: 0 },
};

export const PRODUCTS = [
  { id: 'prod_1', title: 'Premium', insurer: 'Acme Assurances', policyNumber: 'POL-1' },
  { id: 'prod_2', title: 'Multirisque', insurer: 'Acme Assurances', policyNumber: 'POL-2' },
];
