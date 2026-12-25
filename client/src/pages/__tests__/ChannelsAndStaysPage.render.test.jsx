// specs/accounting/platform-monthly-nights-and-revenue.md rules 1, 12, 14-20, as carried by specs/accounting/finance-channels-and-stays.md
// rules 11-17 — the page renders what the server sent: the ranking by exercise with its year view and share bars, the monthly
// chart, the months × channels table and a cell's detail, the four measures, the breakdown of the stays, the empty exercise,
// a refused load, the phone cards; the two former addresses redirect.
import React from 'react';
import {
  render, screen, fireEvent, waitFor, within,
} from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn() } }));
vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getPlatformsMonthly: vi.fn(), getFinanceStayProfile: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import { financeApi } from '../../services/financeApi';
import ChannelsAndStaysPage from '../ChannelsAndStaysPage';
import { ChannelsRedirect } from '../../App';
import { PAYLOAD, EMPTY_PAYLOAD, setupMatchMedia } from './platformMonthlyFixtures';
import { PROFILE } from './stayProfileFixtures';

const renderAt = (entry = '/finance/canaux') => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes>
      <Route path="/finance/canaux" element={<ChannelsAndStaysPage />} />
      <Route path="/finance/profil" element={<ChannelsRedirect />} />
      <Route path="/finance/plateformes" element={<ChannelsRedirect />} />
    </Routes>
  </MemoryRouter>,
);
const detailTable = () => within(screen.getByText('Détail par mois').closest('section')).getByRole('table');
const queryDetailTable = () => within(screen.getByText('Détail par mois').closest('section')).queryByRole('table');
const text = (el) => el.textContent.replace(/\s+/g, ' ');

beforeEach(() => {
  setupMatchMedia(false);
  dashboardApi.getToday.mockReset().mockResolvedValue({ today: '2026-12-12' }); // date-literal-ok: a fixture day
  financeApi.getPlatformsMonthly.mockReset().mockResolvedValue(PAYLOAD);
  financeApi.getFinanceStayProfile.mockReset().mockResolvedValue(PROFILE);
});

test('rule 1 — the URL exercise and logement are what the page asks for, and the ranking starts on two exercises', async () => {
  renderAt('/finance/canaux?exercice=2026&logement=2');
  await screen.findByText('Classement par exercice');
  expect(financeApi.getPlatformsMonthly.mock.calls[0][0]).toEqual({ exercice: '2026', logement: '2', rang: '2' });
  expect(financeApi.getFinanceStayProfile.mock.calls[0][0]).toEqual({ fiscalYear: '2026', propertyId: '2' });
});

test('rule 13 — « Nuits · Séjours · Montant · Panier moyen » switches the ranking, the chart and the table cells; the default is Nuits', async () => {
  renderAt();
  const group = await screen.findByTestId('ranking-group-2027');
  expect(text(group)).toContain('289 nuits');
  expect(text(within(group).getByTestId('ranking-row-2027-direct'))).toContain('104');
  expect(text(screen.getByTestId('cell-2026-10-direct'))).toContain('10');
  fireEvent.click(screen.getByRole('button', { name: 'Montant' }));
  expect(text(screen.getByTestId('ranking-group-2027'))).toMatch(/37\s174\s€/);
  // The server ranks per measure: under « Montant » Airbnb leads.
  const rows = within(screen.getByTestId('ranking-group-2027')).getAllByRole('listitem');
  expect(text(rows[0])).toContain('Airbnb');
  expect(text(screen.getByTestId('cell-2026-10-direct'))).toMatch(/1\s000\s€/);
  expect(screen.getByTestId('platform-monthly-chart')).toHaveAttribute('aria-label', expect.stringContaining('Montant par mois'));
});

test('rule 13 — « Séjours » ranks by stays with their share; « Panier moyen » has no share column and no year view', async () => {
  renderAt();
  await screen.findByTestId('ranking-group-2027');
  fireEvent.click(screen.getByRole('button', { name: 'Séjours' }));
  const group = screen.getByTestId('ranking-group-2027');
  expect(text(group)).toContain('72 séjours');
  expect(text(within(group).getByTestId('ranking-row-2027-direct'))).toContain('54 %');
  expect(screen.getByTestId('platform-year-view')).toHaveAttribute('aria-label', expect.stringContaining('en séjours'));
  fireEvent.click(screen.getByRole('button', { name: 'Panier moyen' }));
  const basket = screen.getByTestId('ranking-group-2027');
  expect(text(basket)).toMatch(/516\s€/);
  expect(text(within(basket).getByTestId('ranking-row-2027-platform:airbnb'))).not.toContain('%');
  expect(screen.queryByTestId('platform-year-view')).toBeNull();
  expect(text(screen.getByTestId('cell-2026-10-direct'))).toMatch(/1\s000\s€/);
  expect(screen.getByTestId('platform-monthly-chart')).toBeInTheDocument();
});

test('rule 15 — « Répartition des séjours » splits by length, lead time or price band; no channel split and no Nombre / Montant switch', async () => {
  renderAt();
  const card = (await screen.findByText('Répartition des séjours')).closest('section');
  expect(within(card).getByRole('button', { name: 'Durée' })).toBeInTheDocument();
  expect(within(card).queryByRole('button', { name: 'Canal' })).toBeNull();
  expect(within(card).queryByRole('button', { name: 'Nombre' })).toBeNull();
  expect(text(card)).toContain('1–2 nuits');
  expect(text(card)).toContain('Part des séjours');
  fireEvent.click(within(card).getByRole('button', { name: 'Tranche de prix' }));
  expect(text(card)).toContain('Moins de 300 €');
});

test('rule 11 — the two former addresses open the merged page, the exercise and the logement kept', async () => {
  renderAt('/finance/profil?exercice=2026&logement=2&periode=month&mois=2026-07');
  await screen.findByText('Classement par exercice');
  expect(financeApi.getPlatformsMonthly.mock.calls[0][0]).toEqual({ exercice: '2026', logement: '2', rang: '2' });
});

test('rule 16 — one group per exercise, newest first, the current one flagged and compared on last year, shares and points as sent', async () => {
  renderAt();
  const now = await screen.findByTestId('ranking-group-2027');
  expect(text(now)).toContain('Exercice 2026-2027 · en cours');
  // specs/accounting/finance-last-year-whole-exercise.md rule 1 — last year is read final: no « à la même date ».
  expect(text(now)).toContain('vs 2025-26');
  expect(text(now)).not.toContain('à la même date');
  const direct = within(now).getByTestId('ranking-row-2027-direct');
  expect(text(direct)).toContain('37 %');
  expect(text(direct)).toContain('+6 pt');
  expect(text(screen.getByTestId('ranking-row-2027-platform:airbnb'))).toContain('63 %');
  const before = screen.getByTestId('ranking-group-2026');
  expect(text(before)).toContain("pas d'an dernier");
  expect(within(before).queryByText(/pt$/)).toBeNull();
  const shownBefore = financeApi.getPlatformsMonthly.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Tous' }));
  await waitFor(() => expect(financeApi.getPlatformsMonthly.mock.calls.length).toBeGreaterThan(shownBefore));
  expect(financeApi.getPlatformsMonthly.mock.calls.at(-1)[0].rang).toBe('all');
  fireEvent.click(screen.getByRole('button', { name: '1 exercice' }));
  await waitFor(() => expect(financeApi.getPlatformsMonthly.mock.calls.at(-1)[0].rang).toBe('1'));
});

test('rule 16b — the year view sits at the top of the ranking, readable by its label and carrying no figure', async () => {
  renderAt();
  const view = await screen.findByTestId('platform-year-view');
  expect(view).toHaveAttribute('aria-label', expect.stringContaining('en nuits'));
  const panel = view.closest('section');
  expect(panel.firstElementChild.textContent).toContain('Classement par exercice');
  expect(text(view)).not.toMatch(/\d{3}/);
});

test('rule 17 — the monthly chart is axis and legend only: its aria-label points to the table, the hatched months have their legend', async () => {
  renderAt();
  const chart = await screen.findByTestId('platform-monthly-chart');
  expect(chart).toHaveAttribute('aria-label', expect.stringContaining('Les chiffres sont dans le tableau « Détail par mois »'));
  expect(chart.closest('section')).toHaveTextContent('Déjà vendu, à venir');
  expect(chart.closest('section')).toHaveTextContent('Exercice 2025-2026');
  expect(document.querySelector('.recharts-tooltip-wrapper')).toBeNull();
});

test('rule 14 — no key-figure tiles and no total row: each figure of the exercise stands once', async () => {
  renderAt();
  await screen.findByTestId('ranking-group-2027');
  expect(screen.queryByText('En tête')).toBeNull();
  const table = detailTable();
  expect(within(table).queryByRole('rowheader', { name: /^Exercice/ })).toBeNull();
  expect(within(table).getAllByRole('row')).toHaveLength(1 + PAYLOAD.months.length);
  expect(screen.getAllByText(/289/)).toHaveLength(1);
});

test('rule 18 — months × platforms, the share of the month under each value, then total, last year and change; « à venir » on a month not over', async () => {
  renderAt();
  const row = await screen.findByTestId('month-row-2026-10');
  const headers = within(detailTable()).getAllByRole('columnheader').map((h) => h.textContent.trim());
  expect(headers).toEqual(['Mois', 'Direct', 'Airbnb', 'Total', '2025-26', 'Écart']);
  const cell = text(within(row).getByTestId('cell-2026-10-direct'));
  expect(cell).toContain('10');
  expect(cell).toContain('63 %');
  expect(text(row)).toContain('16');
  expect(text(row)).toContain('12');
  expect(text(row)).toContain('+20,0 %');
  expect(text(screen.getByTestId('month-row-2026-12'))).toContain('en cours');
  expect(text(screen.getByTestId('month-row-2026-10'))).not.toContain('en cours');
  // A month with no comparable twin reads « — », never an invented change.
  expect(text(screen.getByTestId('month-row-2026-11'))).toContain('—');
});

test('rule 19 — a cell opens its detail under the table, one at a time, marked open; it shows what the cell does not', async () => {
  renderAt();
  const direct = await screen.findByTestId('cell-2026-10-platform:airbnb');
  expect(direct).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(direct);
  expect(direct).toHaveAttribute('aria-expanded', 'true');
  const detail = screen.getByTestId('cell-detail');
  expect(text(detail)).toContain('Airbnb · Octobre 2026');
  expect(text(detail)).toMatch(/Montant net.*430,00\s€/);
  expect(text(detail)).toMatch(/Brut payé par le voyageur.*500,00\s€/);
  expect(text(detail)).toMatch(/Commission.*70,00\s€/);
  expect(text(detail)).toContain('14 %');
  expect(text(detail)).toContain('Face à octobre 2025');
  expect(text(detail)).not.toContain('à la même date');
  expect(text(detail)).toContain('+10,0 pt');
  fireEvent.click(screen.getByTestId('cell-2026-10-direct'));
  expect(screen.getAllByTestId('cell-detail')).toHaveLength(1);
  expect(direct).toHaveAttribute('aria-expanded', 'false');
  expect(text(screen.getByTestId('cell-detail'))).toContain('Direct · Octobre 2026');
  fireEvent.click(screen.getByTestId('cell-2026-10-direct'));
  expect(screen.queryByTestId('cell-detail')).toBeNull();
});

test('rule 19 — a month not over reads last year final, a month without twin says there is nothing to compare', async () => {
  renderAt();
  fireEvent.click(await screen.findByTestId('cell-2026-12-direct'));
  expect(text(screen.getByTestId('cell-detail'))).toContain('Face à décembre 2025');
  expect(text(screen.getByTestId('cell-detail'))).not.toContain('à la même date');
  fireEvent.click(screen.getByTestId('cell-2026-11-direct'));
  expect(text(screen.getByTestId('cell-detail'))).toContain('Pas de novembre 2025 à comparer.');
});

test('rule 12 — the notice of a history too short to compare is shown under the chart', async () => {
  financeApi.getPlatformsMonthly.mockResolvedValue({ ...PAYLOAD, comparable: false, comparison: { ...PAYLOAD.comparison, comparable: false, notice: "Historique depuis octobre 2026 : pas encore d'an dernier à comparer." } });
  renderAt();
  expect(await screen.findByRole('note')).toHaveTextContent("Historique depuis octobre 2026 : pas encore d'an dernier à comparer.");
});

test('rule 20 — an exercise with no night says so and keeps its selectors', async () => {
  financeApi.getPlatformsMonthly.mockResolvedValue(EMPTY_PAYLOAD);
  renderAt();
  expect(await screen.findByText("Aucune nuit vendue sur l'exercice.")).toBeInTheDocument();
  expect(screen.getByLabelText('Exercice')).toBeInTheDocument();
  expect(screen.getByLabelText('Logement')).toBeInTheDocument();
  expect(screen.queryByText('Classement par exercice')).toBeNull();
});

test('rule 1 — a refused load shows the server message with a retry, and « Tous les logements » clears the URL', async () => {
  financeApi.getPlatformsMonthly.mockReset().mockRejectedValueOnce({ error: 'Logement inconnu.' }).mockResolvedValue(PAYLOAD);
  renderAt('/finance/canaux?logement=99');
  expect(await screen.findByText('Logement inconnu.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tous les logements' }));
  await screen.findByTestId('ranking-group-2027');
  expect(financeApi.getPlatformsMonthly.mock.calls.at(-1)[0].logement).toBe('');
});

test('rule 19 — on a phone the table is one card per month and the detail opens inside the card under the tapped line', async () => {
  setupMatchMedia(true);
  renderAt();
  const card = await screen.findByTestId('month-card-2026-10');
  expect(queryDetailTable()).toBeNull();
  expect(text(card)).toContain('Octobre 2026');
  fireEvent.click(within(card).getByTestId('cell-2026-10-platform:airbnb'));
  expect(within(card).getByTestId('cell-detail')).toBeInTheDocument();
  expect(screen.getAllByTestId('cell-detail')).toHaveLength(1);
  expect(text(screen.getByTestId('month-card-2026-12'))).toContain('en cours');
});
