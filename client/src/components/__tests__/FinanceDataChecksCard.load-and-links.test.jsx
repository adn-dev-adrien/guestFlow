// specs/accounting/finance-data-checks.md §3 rules 15, 16 and 17 — the Suivi financier's « À vérifier »: what it asks, where its
// items lead, and a refusal kept inside the card.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import { PAYLOAD, EMPTY_PAYLOAD } from './dataChecksFixtures';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinanceDataChecks: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import FinanceDataChecksCard from '../FinanceDataChecksCard';

const FROM = '/finance?exercice=2026&logement=3';
const ui = (props) => (
  <ThemeProvider theme={theme}>
    <MemoryRouter initialEntries={[FROM]}><FinanceDataChecksCard fiscalYear={2026} propertyId="3" refreshKey={0} {...props} /></MemoryRouter>
  </ThemeProvider>
);
const open = (label) => fireEvent.click(screen.getAllByRole('button').find((b) => b.hasAttribute('aria-expanded') && b.textContent.includes(label)));

beforeEach(() => { financeApi.getFinanceDataChecks.mockReset(); });

test('rule 16: asks the page’s exercise and logement; a stay opens its fiche with the way back, a month the tax page on it', async () => {
  financeApi.getFinanceDataChecks.mockResolvedValue(PAYLOAD);
  render(ui());
  await screen.findByText('Exercice 2026');
  expect(financeApi.getFinanceDataChecks).toHaveBeenCalledWith({ fiscalYear: 2026, propertyId: '3' });
  open('Séjours terminés sans taxe');
  expect(screen.getByRole('link', { name: /202609011/ })).toHaveAttribute('href', `/reservations/412?from=${encodeURIComponent(FROM)}`);
  open('Mois passés');
  // specs/tourist-tax/tourist-tax-report-v2.md rule 31 (review R4-6) — the logement the item was counted on goes with it.
  expect(screen.getByRole('link', { name: /Septembre 2026/ })).toHaveAttribute('href', `/finance/tourist-tax?month=2026-09&propertyId=3&from=${encodeURIComponent(FROM)}`);
});

test('rule 16: on every logement, the month link carries none', async () => {
  financeApi.getFinanceDataChecks.mockResolvedValue(PAYLOAD);
  render(ui({ propertyId: '' }));
  await screen.findByText('Exercice 2026');
  open('Mois passés');
  expect(screen.getByRole('link', { name: /Septembre 2026/ }).getAttribute('href')).toMatch(/^\/finance\/tourist-tax\?month=2026-09&from=/);
});

test('rule 15: nothing to check reads one line', async () => {
  financeApi.getFinanceDataChecks.mockResolvedValue(EMPTY_PAYLOAD);
  render(ui());
  expect(await screen.findByText('Rien à vérifier sur l’exercice.')).toBeInTheDocument();
});

test('rule 17: a refusal stays in the card with its reason and a retry that reads again', async () => {
  financeApi.getFinanceDataChecks.mockRejectedValueOnce({ error: 'Logement inconnu.' }).mockResolvedValue(PAYLOAD);
  render(ui());
  expect(await screen.findByText('Logement inconnu.')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'À vérifier' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByText('Exercice 2026')).toBeInTheDocument();
  expect(financeApi.getFinanceDataChecks).toHaveBeenCalledTimes(2);
});

test('rule 17: a network failure without a reason gets the card’s own sentence', async () => {
  financeApi.getFinanceDataChecks.mockRejectedValue(new Error('x'));
  render(ui());
  expect(await screen.findByText('Impossible de charger les contrôles.')).toBeInTheDocument();
});

test('rule 16: an answer for a logement left behind never lands on the new one', async () => {
  let late;
  financeApi.getFinanceDataChecks
    .mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }))
    .mockResolvedValueOnce(EMPTY_PAYLOAD);
  const view = render(ui());
  view.rerender(ui({ propertyId: '4' }));
  expect(await screen.findByText('Rien à vérifier sur l’exercice.')).toBeInTheDocument();
  late(PAYLOAD);
  await waitFor(() => expect(financeApi.getFinanceDataChecks).toHaveBeenCalledTimes(2));
  expect(screen.getByText('Rien à vérifier sur l’exercice.')).toBeInTheDocument();
  expect(screen.queryByText(/Séjours terminés sans taxe/)).not.toBeInTheDocument();
});

test('rule 16: the page’s refresh reads the checks again', async () => {
  financeApi.getFinanceDataChecks.mockResolvedValue(PAYLOAD);
  const view = render(ui());
  await screen.findByText('Exercice 2026');
  view.rerender(ui({ refreshKey: 1 }));
  await waitFor(() => expect(financeApi.getFinanceDataChecks).toHaveBeenCalledTimes(2));
});
