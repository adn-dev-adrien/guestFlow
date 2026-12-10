// specs/resources/outside-booking-fiche-page.md rule 38 (amended 2026-12-01) — « En fin de séance » can be taken back from the screen: a reopened visit whose complement is deferred starts on
// that choice, and picking another one commits `deferComplementToEnd: false`, even with nothing new added.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import api from '../../../api';
import { visitPayload, fakeQuote, goToStep } from './arrivalVisitFixtures';

// The arrival dialog reads the plugins' arrival steps (`useSlot`); with no AuthProvider here, no plugin contributes.
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../api', () => ({
  default: {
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
  const deferred = visitPayload({ deferComplementToEnd: true });
  api.getResourceVisit.mockResolvedValue(deferred);
  api.quoteResourceVisit.mockImplementation(fakeQuote(deferred));
  api.commitResourceVisit.mockResolvedValue({ visit: deferred, invoice: null });
});

test('rule 38 — a reopened deferred visit starts on « En fin de séance »; « Pas maintenant » takes it back: the quote and the commit carry false', async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  await waitFor(() => expect(screen.getByRole('button', { name: 'En fin de séance' })).toHaveClass('MuiButton-contained'));
  fireEvent.click(screen.getByRole('button', { name: 'Pas maintenant' }));
  await waitFor(() => expect(api.quoteResourceVisit).toHaveBeenLastCalledWith(5, expect.objectContaining({ deferComplementToEnd: false }), expect.anything()));
  fireEvent.click(screen.getByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(api.commitResourceVisit).toHaveBeenCalled());
  expect(api.commitResourceVisit.mock.calls[0][1].deferComplementToEnd).toBe(false);
});

test('rule 38 — a deferred visit left on « En fin de séance » sends no deferral at all (nothing changed)', async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Récapitulatif');
  await waitFor(() => expect(screen.getByRole('button', { name: 'En fin de séance' })).toHaveClass('MuiButton-contained'));
  expect(api.quoteResourceVisit).not.toHaveBeenCalled();
});
