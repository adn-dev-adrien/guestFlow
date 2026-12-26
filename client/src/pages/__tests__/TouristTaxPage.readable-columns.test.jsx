// specs/tourist-tax/tourist-tax-list-readable-columns.md rules 1-4, 6, 9 — the per-logement table reads dates first, majeurs / mineurs,
// the stay amount HT, with one header row and no person-night column; below `lg` a list of rows with the same figures.
import { vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { reportOf, renderTaxPage, setPhone, TOTALS } from './touristTaxReportFixtures';

vi.mock('../../services/financeApi', () => ({
  __esModule: true,
  financeApi: {
    getTouristTaxReport: vi.fn(), setTouristTaxDeclared: vi.fn(), declareTouristTaxProperty: vi.fn(), downloadTouristTaxReportCsv: vi.fn(),
  },
}));

import { financeApi as api } from '../../services/financeApi';

const ROWS = [
  // date-literal-ok: display-only fixture dates, the page compares none of them with today
  { reservationId: 1, reservationName: 'Alice Un', startDate: '2026-06-02', endDate: '2026-06-04', adults: 2, children: 1, nightsCount: 2, taxAmount: 4.8, stayAmount: 210.5 },
  // date-literal-ok: display-only fixture dates, the page compares none of them with today
  { reservationId: 2, reservationName: 'Bob Deux', startDate: '2026-06-10', endDate: '2026-06-11', adults: 1, children: 0, nightsCount: 1, taxAmount: 1.2, stayAmount: 80 },
  // date-literal-ok: display-only fixture dates, the page compares none of them with today
  { reservationId: 2, addedGuestsRow: true, reservationName: 'Bob Deux', startDate: '2026-06-10', endDate: '2026-06-11', adults: 1, nightsCount: 1, taxAmount: 1.2, stayAmount: null },
];
const report = () => reportOf(ROWS, {
  totals: TOTALS,
  byProperty: [{ ...TOTALS, propertyId: 1, propertyName: 'Gîte', declarableRowsCount: 1, nights: 3, taxedPersons: 4, exemptPersons: 1, stayAmount: 290.5, amount: 7.2 }],
});

beforeEach(() => {
  setPhone(false);
  api.getTouristTaxReport.mockReset().mockResolvedValue(report());
});
afterAll(() => setPhone(null));

test('rules 2-4: one header row — Majeurs, Mineurs, Hébergement HT, Taxe — and no person-night nor group header', async () => {
  renderTaxPage();
  await screen.findByText('Alice Un');
  const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
  expect(headers).toEqual(['Déclarée', 'Séjour Gîte', 'Nuits', 'Majeurs', 'Mineurs', 'Hébergement HT', 'Taxe']);
  const table = screen.getByRole('table');
  expect(within(table).queryByText(/nuitées/i)).toBeNull();
  expect(within(table).queryByText('Personnes')).toBeNull();
});

test('rule 1: the dates lead the « Séjour » cell, the name under them', async () => {
  renderTaxPage();
  const name = await screen.findByText('Alice Un');
  const cell = name.closest('td');
  expect(cell.textContent.startsWith('02/06 → 04/06')).toBe(true);
  expect(cell.textContent).toContain('Alice Un');
  expect(within(cell).getByText('02/06 → 04/06')).toHaveStyle({ fontWeight: '600' });
});

test('rule 5: Hébergement HT shows the stay amount, « — » on a row of added guests', async () => {
  renderTaxPage();
  await screen.findByText('Alice Un');
  const rows = screen.getAllByRole('row');
  const alice = rows.find((r) => within(r).queryByText('Alice Un'));
  expect(alice).toHaveTextContent('210,50 €');
  const added = rows.find((r) => /Complément de taxe de séjour/.test(r.textContent));
  const cells = within(added).getAllByRole('cell');
  expect(cells[5]).toHaveTextContent('—');
});

test('rule 6: the total row carries the server sums — majeurs, mineurs, nights, Hébergement HT', async () => {
  renderTaxPage();
  await screen.findByText('Alice Un');
  const total = document.querySelector('[data-property-total="1"]');
  expect(Array.from(total.querySelectorAll('td')).map((c) => c.textContent)).toEqual(['', 'Total Gîte', '3', '4', '1', '290,50 €', '7,20 €']);
});

test('rule 9: below lg, dates and tax on line one, name, then « n majeurs · n mineur · n nuits · montant »', async () => {
  setPhone(true);
  renderTaxPage();
  const name = await screen.findByText('Alice Un');
  const item = name.closest('[role="button"]');
  expect(item).toHaveTextContent('02/06 → 04/06');
  expect(item).toHaveTextContent('2 majeurs · 1 mineur · 2 nuits · 210,50 € HT');
  expect(item).toHaveTextContent('4,80 €');
  expect(item).not.toHaveTextContent(/nuitée/);
  const bob = screen.getAllByText('Bob Deux')[0].closest('[role="button"]');
  expect(bob).toHaveTextContent('1 majeur · 0 mineur · 1 nuit · 80,00 €');
});

test('rules 7, 8: a percentage-mode logement orders Hébergement HT · Nuit HT / occupant · Base taxée HT · Taxe', async () => {
  api.getTouristTaxReport.mockResolvedValue(reportOf([{ ...ROWS[0], nightPricePerOccupantHt: 45.43, accommodationAmount: 180 }]));
  renderTaxPage();
  await screen.findByText('Alice Un');
  expect(screen.getAllByRole('columnheader').map((h) => h.textContent).slice(3))
    .toEqual(['Majeurs', 'Mineurs', 'Hébergement HT', 'Nuit HT / occupant', 'Base taxée HT', 'Taxe']);
});

test('rule 7: the percentage columns are the logement\'s own — the per-person logement beside it never shows them', async () => {
  api.getTouristTaxReport.mockResolvedValue(reportOf([
    ROWS[0],
    { ...ROWS[1], propertyId: 2, propertyName: 'Lodge', nightPricePerOccupantHt: 45.43, accommodationAmount: 180 },
  ]));
  renderTaxPage();
  await screen.findByText('Alice Un');
  const [gite, lodge] = screen.getAllByRole('table');
  expect(within(gite).getAllByRole('columnheader').map((h) => h.textContent)).not.toContain('Base taxée HT');
  expect(within(lodge).getAllByRole('columnheader').map((h) => h.textContent)).toContain('Base taxée HT');
});

test('rule 10: the nuitée hint stays on the logement card tile, not in the table', async () => {
  renderTaxPage();
  await screen.findByText('Alice Un');
  const table = screen.getByRole('table');
  expect(within(table).queryByLabelText(/1 nuitée = 1 personne/)).toBeNull();
  expect(screen.getAllByLabelText(/1 nuitée = 1 personne/).length).toBeGreaterThan(0);
});
