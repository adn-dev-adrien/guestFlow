// specs/resources/outside-booking-fiche-page.md rule 38 — the arrival recap offers the stay's fourth settlement choice « En fin de séance » (specs/sas/defer-arrival-complement-to-checkout.md):
// it appears once the door added an extra, asks the quote and the commit with `deferComplementToEnd`, and takes nothing now.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import { visitPayload, fakeQuote, goToStep } from './arrivalVisitFixtures';

// The arrival dialog reads the plugins' arrival steps (`useSlot`); with no AuthProvider here, no plugin contributes.
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    issueResourceBookingInvoice: vi.fn(),
    attachResourceBookingInvoice: vi.fn(),
  },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload());
  reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote());
  reservationsApi.commitResourceVisit.mockResolvedValue({ visit: visitPayload(), invoice: null });
});

async function toRecapWithAnExtra(withExtra = true) {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  if (withExtra) {
    await goToStep('Options');
    fireEvent.click(await screen.findByLabelText('Bière locale'));
    await screen.findByText('1 × 6,50 € · TVA 20 %');
  }
  await goToStep('Récapitulatif');
}

test('rule 38 — with an extra at the door the recap offers CB / Chèque, Payé en liquide, Pas maintenant AND « En fin de séance »', async () => {
  await toRecapWithAnExtra();
  ['CB / Chèque', 'Payé en liquide', 'Pas maintenant', 'En fin de séance'].forEach((name) => expect(screen.getByRole('button', { name })).toBeInTheDocument());
});

test('rule 38 — nothing added at the door: no fourth choice', async () => {
  await toRecapWithAnExtra(false);
  await screen.findByRole('button', { name: 'Pas maintenant' });
  expect(screen.queryByRole('button', { name: 'En fin de séance' })).toBeNull();
});

test('rule 38 — « En fin de séance » asks the quote with `deferComplementToEnd`, collects nothing and commits the deferral', async () => {
  await toRecapWithAnExtra();
  fireEvent.click(screen.getByRole('button', { name: 'En fin de séance' }));
  await waitFor(() => expect(reservationsApi.quoteResourceVisit).toHaveBeenLastCalledWith(5, expect.objectContaining({ deferComplementToEnd: true }), expect.anything()));
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceVisit).toHaveBeenCalled());
  const body = reservationsApi.commitResourceVisit.mock.calls[0][1];
  expect(body.deferComplementToEnd).toBe(true);
  expect(body.payment).toBeNull();
});

test('rule 38 — clicking the selected « En fin de séance » again falls back to « Pas maintenant » and drops the flag', async () => {
  await toRecapWithAnExtra();
  fireEvent.click(screen.getByRole('button', { name: 'En fin de séance' }));
  fireEvent.click(screen.getByRole('button', { name: 'En fin de séance' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pas maintenant' })).toHaveClass('MuiButton-contained'));
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(reservationsApi.commitResourceVisit).toHaveBeenCalled());
  expect(reservationsApi.commitResourceVisit.mock.calls[0][1].deferComplementToEnd).toBeUndefined();
});
