// specs/accounting/finance-data-checks.md rule 24 — a stay of « Taxe de séjour manquante » is accepted or restored from its row: the card
// sends the choice for that stay, then reads the checks again.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import { PAYLOAD } from './dataChecksFixtures';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinanceDataChecks: vi.fn(), setTouristTaxMissingAccepted: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import FinanceDataChecksCard from '../FinanceDataChecksCard';

const withActions = {
  ...PAYLOAD,
  checks: [
    { ...PAYLOAD.checks[0], items: PAYLOAD.checks[0].items.map((i) => ({ ...i, actionLabel: 'Accepter' })) },
    {
      key: 'tourist-tax-missing-accepted', severity: 'info', label: 'Taxe de séjour manquante acceptée', hint: 'Acceptés.', count: 1, moreCount: 0,
      items: [{ reservationId: 500, label: '202601001 · Estiva · 10/01 → 13/01', detail: 'Taxe calculée : 25,20 €', actionLabel: 'Rétablir' }],
    },
  ],
};

const ui = () => (
  <ThemeProvider theme={theme}>
    <MemoryRouter><FinanceDataChecksCard fiscalYear={2026} propertyId="" refreshKey={0} /></MemoryRouter>
  </ThemeProvider>
);
const open = (label) => fireEvent.click(screen.getAllByRole('button').find((b) => b.hasAttribute('aria-expanded') && b.textContent.includes(label)));

beforeEach(() => {
  financeApi.getFinanceDataChecks.mockReset().mockResolvedValue(withActions);
  financeApi.setTouristTaxMissingAccepted.mockReset().mockResolvedValue({ ok: true });
});

test('rule 24: « Accepter » sends accepted=true for that stay, then the checks are read again', async () => {
  render(ui());
  await screen.findByText('Exercice 2026');
  open('Séjours terminés sans taxe');
  fireEvent.click(screen.getAllByRole('button', { name: 'Accepter' })[0]);
  await waitFor(() => expect(financeApi.setTouristTaxMissingAccepted).toHaveBeenCalledWith(412, true));
  await waitFor(() => expect(financeApi.getFinanceDataChecks).toHaveBeenCalledTimes(2));
});

test('rule 24: « Rétablir » sends accepted=false for the accepted stay', async () => {
  render(ui());
  await screen.findByText('Exercice 2026');
  open('Taxe de séjour manquante acceptée');
  fireEvent.click(screen.getByRole('button', { name: 'Rétablir' }));
  await waitFor(() => expect(financeApi.setTouristTaxMissingAccepted).toHaveBeenCalledWith(500, false));
});

test('rule 24: a refused choice is told in the card and the checks are not read again', async () => {
  financeApi.setTouristTaxMissingAccepted.mockRejectedValue({ error: 'Réservation non trouvée' });
  render(ui());
  await screen.findByText('Exercice 2026');
  open('Séjours terminés sans taxe');
  fireEvent.click(screen.getAllByRole('button', { name: 'Accepter' })[0]);
  expect(await screen.findByText('Réservation non trouvée')).toBeInTheDocument();
  expect(financeApi.getFinanceDataChecks).toHaveBeenCalledTimes(1);
});
