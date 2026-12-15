// specs/accounting/finance-channels-and-stays.md rules 6-8 — the tiles hold their title on one line, « Séjours » and « Logements » show
// the count alone (the title says what it counts), the pill of « Séjours » reads « N-1 : 52 », and the layout is 2 / 4 / one row.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinanceDashboard: vi.fn(), getFinanceDashboardDetail: vi.fn(), getVatFranchise: vi.fn() } }));
vi.mock('../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { markPayment: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import FinancePage from '../FinancePage';
import { COMPARED } from './financeComparisonFixtures';

const renderPage = () => render(<MemoryRouter initialEntries={['/finance']}><FinancePage /></MemoryRouter>);

beforeEach(() => {
  financeApi.getFinanceDashboard.mockReset().mockResolvedValue(COMPARED);
  financeApi.getFinanceDashboardDetail.mockReset().mockResolvedValue({});
  financeApi.getVatFranchise.mockReset().mockResolvedValue(null);
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});

const tileOf = async (label) => (await screen.findByRole('button', { name: `${label} : afficher le détail` })).parentElement;

test('rule 7 — the short titles of the tiles', async () => {
  renderPage();
  await screen.findByRole('button', { name: 'Encaissé : afficher le détail' });
  const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter((l) => l && l.endsWith(' : afficher le détail')).map((l) => l.replace(' : afficher le détail', ''));
  expect(names).toEqual(expect.arrayContaining(['Encaissé', 'À encaisser', 'En retard', 'Séjours', 'Logements', 'Canaux']));
  expect(names).not.toEqual(expect.arrayContaining(['Reste à encaisser']));
  expect(names).not.toEqual(expect.arrayContaining(['Réservations']));
});

test('rule 7 — « Séjours » and « Logements » show the count alone, « Séjours » carries « N-1 : 52 »', async () => {
  renderPage();
  const stays = await tileOf('Séjours');
  expect(stays.textContent).toMatch(/Séjours\d+/);
  expect(stays.textContent).not.toMatch(/\d+\s*séjours?\b(?! )/i);
  const properties = await tileOf('Logements');
  expect(properties.textContent).not.toMatch(/\d\s*logements/);
  expect(stays).toHaveTextContent(/\(N-1 : \d+\)/);
});

test('rule 6 — the title never wraps; rule 8 — a figure is never cut short', async () => {
  renderPage();
  const tile = await tileOf('Séjours');
  const label = screen.getByText('Séjours', { selector: 'p, span' });
  expect(getComputedStyle(label).whiteSpace).toBe('nowrap');
  const figure = [...tile.querySelectorAll('p')].find((p) => /^\d+$/.test(p.textContent));
  // A 7-figure amount fits by its size (checked in a browser on the shadow), never by an ellipsis that would misread it.
  expect(getComputedStyle(figure).textOverflow).not.toBe('ellipsis');
  expect(getComputedStyle(figure).whiteSpace).toBe('nowrap');
});
