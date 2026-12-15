// Fixture of the « Répartition des séjours » suites (specs/accounting/finance-channels-and-stays.md, specs/accounting/stay-profile.md): a payload shaped as the server
// sends it. Not a test file.
const row = (key, label, count, amount, cp, ap) => ({
  key, label, count, amount, countPercent: cp, amountPercent: ap, countShare: cp / 100, amountShare: ap / 100, countBar: 1, amountBar: 1,
});
const SOURCE = { source: 'stays', sourceLabel: 'Sur les montants des séjours' };

export const PROFILE = {
  fiscalYear: { key: 2026, label: '2026', isCurrent: true, previousLabel: '2025' },
  fiscalYears: [{ key: 2026, label: '2026', isCurrent: true }, { key: 2025, label: '2025', isCurrent: false }],
  months: [{ month: '2026-07', label: 'juillet 2026' }], // date-literal-ok: a fixture payload
  propertyId: null,
  properties: [{ id: 1, name: 'Gîte' }, { id: 2, name: 'Tente' }],
  empty: false,
  totals: { count: 4, amount: 2000 },
  dimensions: [
    { key: 'length', label: 'Durée', ...SOURCE, rows: [row('n1-2', '1–2 nuits', 3, 800, 75, 40), row('n3-4', '3–4 nuits', 0, 0, 0, 0), row('n5-6', '5–6 nuits', 0, 0, 0, 0), row('n7+', '7 nuits et +', 1, 1200, 25, 60)] },
    { key: 'lead', label: 'Délai', ...SOURCE, rows: [row('d0-6', 'Moins de 7 j', 4, 2000, 100, 100)] },
    { key: 'price', label: 'Tranche de prix', ...SOURCE, rows: [row('p0-299', 'Moins de 300 €', 4, 2000, 100, 100)] },
  ],
};

export const EMPTY_PROFILE = {
  ...PROFILE,
  empty: true,
  totals: { count: 0, amount: 0 },
  dimensions: PROFILE.dimensions.map((d) => ({ ...d, rows: d.rows.map((r) => ({ ...r, count: 0, amount: 0, countPercent: null, amountPercent: null, countShare: null, amountShare: null })) })),
};

export function setupMatchMedia() {
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
}
