// specs/reservations/composed-stay-solo-parity.md rule 7 — the quotes list converts a devis saved with forced beds: a BEDS_OVER_CAPACITY refusal
// offers « Forcer l'enregistrement » and retries with `forceCapacity`; declining converts nothing.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import { setViewport, resetViewport } from '../../components/__tests__/viewportFixture';

const { mockNavigate, mockConfirm, mockShowError } = vi.hoisted(() => ({ mockNavigate: vi.fn(), mockConfirm: vi.fn(), mockShowError: vi.fn() }));
vi.mock('react-router', async () => ({
  __esModule: true,
  ...(await vi.importActual('react-router')),
  useNavigate: () => mockNavigate,
}));
vi.mock('../../services/devisApi', () => ({ __esModule: true, devisApi: { getDevis: vi.fn(), deleteDevis: vi.fn(), convertDevisToReservation: vi.fn(), getDevisPdfBlob: vi.fn() } }));
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({ confirm: mockConfirm, alert: vi.fn() }),
  useToast: () => ({ showSuccess: vi.fn(), showError: mockShowError }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));

import { devisApi } from '../../services/devisApi';
import DevisPage from '../DevisPage';

const ROW = {
  id: 7, devisNumber: '2026-08-002', status: 'draft', firstName: 'Client', lastName: 'Exemple',
  propertyName: 'Gite', startDate: '2026-09-04', endDate: '2026-09-06', // date-literal-ok: display only, nothing compares it with today
  finalPrice: 1, touristTaxTotal: 1, totalTtc: 1117.4, originLabel: null,
};
const REFUSAL = Object.assign(new Error('Le nombre de lits simples (5) dépasse la capacité du logement (2).'), { code: 'BEDS_OVER_CAPACITY' });

async function convert() {
  const user = userEvent.setup();
  render(<MemoryRouter><ThemeProvider theme={theme}><DevisPage /></ThemeProvider></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Actions du devis 2026-08-002' }));
  await user.click(screen.getByRole('menuitem', { name: 'Confirmer en réservation' }));
}

beforeEach(() => {
  setViewport(1280);
  mockNavigate.mockReset();
  mockShowError.mockReset();
  mockConfirm.mockReset().mockResolvedValue(true);
  devisApi.getDevis.mockReset().mockResolvedValue([ROW]);
  devisApi.convertDevisToReservation.mockReset().mockRejectedValueOnce(REFUSAL).mockResolvedValue({ reservationId: 9 });
});
afterEach(resetViewport);

test('rule 7 — a bed refusal offers « Forcer » and converts again with forceCapacity', async () => {
  await convert();
  await waitFor(() => expect(devisApi.convertDevisToReservation).toHaveBeenCalledTimes(2));
  expect(devisApi.convertDevisToReservation).toHaveBeenNthCalledWith(1, 7);
  expect(devisApi.convertDevisToReservation).toHaveBeenNthCalledWith(2, 7, { forceCapacity: true });
  expect(mockConfirm).toHaveBeenLastCalledWith(expect.objectContaining({
    title: 'Lits au-delà de la capacité', message: REFUSAL.message, confirmLabel: 'Forcer l\'enregistrement', cancelLabel: 'Annuler', confirmColor: 'warning',
  }));
  expect(mockNavigate).toHaveBeenCalledWith('/reservations/9');
});

test('rule 7 — declining « Forcer » converts nothing and shows no error', async () => {
  mockConfirm.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await convert();
  await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(2));
  expect(devisApi.convertDevisToReservation).toHaveBeenCalledTimes(1);
  expect(mockShowError).not.toHaveBeenCalled();
});
