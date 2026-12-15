// specs/accounting/platform-monthly-nights-and-revenue.md rules 12, 16, 16b, 18, 19 and §6 — the precisions of the page: the
// toolbar survives a refused load, figures give way to a skeleton while they reload, the ranking's header
// row and phone layout, the hatch caption, empty table cells, the cell detail's focus.
import React from 'react';
import {
  render, screen, fireEvent, waitFor, within, act,
} from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getToday: vi.fn() } }));
vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getPlatformsMonthly: vi.fn(), getFinanceStayProfile: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import { financeApi } from '../../services/financeApi';
import ChannelsAndStaysPage from '../ChannelsAndStaysPage';
import { PROFILE } from './stayProfileFixtures';
import { PAYLOAD, setupMatchMedia } from './platformMonthlyFixtures';

const renderAt = (entry = '/finance/canaux') => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes><Route path="/finance/canaux" element={<ChannelsAndStaysPage />} /></Routes>
  </MemoryRouter>,
);
const detailTable = () => within(screen.getByText('Détail par mois').closest('section')).getByRole('table');
const queryDetailTable = () => within(screen.getByText('Détail par mois').closest('section')).queryByRole('table');
const text = (el) => el.textContent.replace(/\s+/g, ' ');
const spaced = (el) => Array.from(el.children).map((c) => c.textContent.trim()).filter(Boolean).join(' ');

beforeEach(() => {
  setupMatchMedia(false);
  dashboardApi.getToday.mockReset().mockResolvedValue({ today: '2026-12-12' }); // date-literal-ok: a fixture day
  financeApi.getPlatformsMonthly.mockReset().mockResolvedValue(PAYLOAD);
  financeApi.getFinanceStayProfile.mockReset().mockResolvedValue(PROFILE);
});

test('§6 — a refused reload keeps the toolbar above the error, and the retry brings the panels back', async () => {
  renderAt();
  await screen.findByTestId('ranking-group-2027');
  financeApi.getPlatformsMonthly.mockRejectedValueOnce({ error: 'Service indisponible.' });
  fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));
  const alert = await screen.findByText('Service indisponible.');
  expect(screen.getByLabelText('Exercice')).toBeInTheDocument();
  expect(screen.getByLabelText('Logement')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Montant' })).toBeInTheDocument();
  const exercise = screen.getByLabelText('Exercice');
  expect(exercise.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByTestId('ranking-group-2027')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /réessayer/i }));
  await screen.findByTestId('ranking-group-2027');
});

test('§6 — while the panels reload they are a skeleton marked busy, never the previous figures', async () => {
  renderAt();
  await screen.findByTestId('ranking-group-2027');
  let release;
  financeApi.getPlatformsMonthly.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'Tous' }));
  await waitFor(() => expect(screen.queryByTestId('ranking-group-2027')).toBeNull());
  expect(queryDetailTable()).toBeNull();
  expect(document.querySelectorAll('[aria-busy="true"]').length).toBeGreaterThan(0);
  expect(screen.getByLabelText('Exercice')).toBeInTheDocument();
  await act(async () => { release(PAYLOAD); });
  await screen.findByTestId('ranking-group-2027');
  expect(detailTable()).toBeInTheDocument();
});

test('rule 16 — the group has a header row (platform, measure, share, vs the previous exercise) and the share change is whole points', async () => {
  renderAt();
  const group = await screen.findByTestId('ranking-group-2027');
  const header = group.querySelector('[aria-hidden="true"]');
  expect(spaced(header)).toBe('Canal Nuits Part vs 2025-26');
  fireEvent.click(screen.getByRole('button', { name: 'Montant' }));
  expect(spaced(screen.getByTestId('ranking-group-2027').querySelector('[aria-hidden="true"]'))).toContain('Net');
  expect(text(screen.getByTestId('ranking-row-2027-direct'))).toContain('+2 pt');
  expect(text(screen.getByTestId('ranking-row-2027-direct'))).not.toContain(',0');
});

test('rule 16 — a group with no change says the server\'s reason, and no « vs » column header', async () => {
  renderAt();
  const oldest = await screen.findByTestId('ranking-group-2026');
  expect(text(oldest)).toContain("pas d'an dernier");
  expect(spaced(oldest.querySelector('[aria-hidden="true"]'))).toBe('Canal Nuits Part');
  const out = JSON.parse(JSON.stringify(PAYLOAD));
  out.ranking.exercises[0].change = null;
  financeApi.getPlatformsMonthly.mockResolvedValue(out);
  fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));
  await waitFor(() => expect(text(screen.getByTestId('ranking-group-2027'))).toContain('pas de mois comparable'));
});

test('§6 — on a phone a ranking row is rank, platform, total and change on the first line, share bar and percent on the second', async () => {
  setupMatchMedia(true);
  renderAt();
  const row = await screen.findByTestId('ranking-row-2027-direct');
  const css = Array.from(document.querySelectorAll('style')).map((n) => n.textContent).join('');
  expect(css).toMatch(/grid-template-areas:\s*"rank name total change" "\. share share share"/);
  const cells = Array.from(row.children).map((c) => text(c));
  expect(cells[0]).toBe('1');
  expect(cells[1]).toContain('Direct');
  expect(cells[2]).toContain('104');
  expect(cells[3]).toContain('37 %');
  expect(cells[4]).toContain('+6 pt');
});

test('rule 16b — the year view keeps only the hatch legend, and the caption follows the months not over of the shown exercises', async () => {
  renderAt();
  const view = await screen.findByTestId('platform-year-view');
  const legend = view.previousElementSibling;
  expect(text(legend)).toBe('Déjà vendu, à venir');
  expect(screen.getByText(/ne compte que ce qui est déjà vendu/)).toBeInTheDocument();
  const out = JSON.parse(JSON.stringify(PAYLOAD));
  out.ranking.exercises.forEach((g) => { g.ahead = false; g.current = true; });
  out.ranking.yearView.forEach((c) => Object.values(c.segments).forEach((s) => { s.nights.pending = 0; s.net.pending = 0; }));
  financeApi.getPlatformsMonthly.mockResolvedValue(out);
  fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));
  await waitFor(() => expect(screen.queryByText(/ne compte que ce qui est déjà vendu/)).toBeNull());
  expect(screen.getByTestId('platform-year-view').previousElementSibling).toBeNull();
});

test('rule 18 — a cell at 0 reads « — » with no share line; a phone card lists only the platforms with a value, or says none', async () => {
  renderAt();
  const empty = await screen.findByTestId('cell-2026-11-platform:airbnb');
  expect(text(empty)).toBe('—');
  expect(text(screen.getByTestId('cell-2026-11-direct'))).toContain('100 %');
});

test('rule 19 — on a phone the empty platforms are not listed and an empty month says so in the measure', async () => {
  setupMatchMedia(true);
  const out = JSON.parse(JSON.stringify(PAYLOAD));
  renderAt();
  const card = await screen.findByTestId('month-card-2026-11');
  expect(within(card).queryByTestId('cell-2026-11-platform:airbnb')).toBeNull();
  expect(within(card).getByTestId('cell-2026-11-direct')).toBeInTheDocument();
  out.months[1].cells.direct = { ...out.months[1].cells.direct, nights: 0, net: 0 };
  financeApi.getPlatformsMonthly.mockResolvedValue(out);
  fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));
  await waitFor(() => expect(text(screen.getByTestId('month-card-2026-11'))).toContain('Aucune nuit'));
  fireEvent.click(screen.getByRole('button', { name: 'Montant' }));
  expect(text(screen.getByTestId('month-card-2026-11'))).toContain('Aucun montant');
});

test('rule 19 — the cell controls its detail, the detail takes the focus, Escape closes it and gives the focus back', async () => {
  renderAt();
  const cell = await screen.findByTestId('cell-2026-10-direct');
  expect(cell).not.toHaveAttribute('aria-controls');
  fireEvent.click(cell);
  const detail = screen.getByTestId('cell-detail');
  expect(cell).toHaveAttribute('aria-controls', detail.id);
  expect(detail.id).not.toBe('');
  expect(document.activeElement).toBe(within(detail).getByRole('heading', { level: 4 }));
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  expect(screen.queryByTestId('cell-detail')).toBeNull();
  expect(document.activeElement).toBe(cell);
});
