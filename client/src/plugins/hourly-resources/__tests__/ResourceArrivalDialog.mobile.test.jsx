// specs/sas/outside-booking-sas.md §6 (responsive) and CLAUDE.md « Responsive design » — on a phone the mini SAS is full screen, the « Reste à payer » is kept at the top, the primary action is
// the last one and full width under the thumb, every touch target is at least 44 px; read-only for a caller the server does not let write, with the server's reason.
import React from 'react';
import { render, screen } from '@testing-library/react';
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

const phone = () => {
  window.matchMedia = (query) => ({
    matches: /max-width/.test(query), media: query,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    onchange: null, dispatchEvent: () => false,
  });
};
afterEach(() => { delete window.matchMedia; });
beforeEach(() => { vi.clearAllMocks(); reservationsApi.getResourceVisit.mockResolvedValue(visitPayload()); reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote()); });

test('on a phone: full screen, « Commencer » / « Suivant » last under the thumb, 48 px footer and 44 px touch targets', async () => {
  phone();
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  const dialog = await screen.findByRole('dialog');
  expect(dialog.className).toMatch(/MuiDialog-paperFullScreen/);
  const footerLast = () => {
    const buttons = Array.from(dialog.querySelectorAll('button')).filter((b) => !b.closest('.MuiDialogContent-root') && b.getAttribute('aria-label') !== 'Quitter' && b.getAttribute('aria-label') !== 'Précédent' && b.textContent !== 'Fiche');
    return buttons[buttons.length - 1];
  };
  expect(await screen.findByRole('button', { name: 'Commencer' })).toBe(footerLast());
  expect(parseInt(getComputedStyle(footerLast()).minHeight, 10)).toBeGreaterThanOrEqual(44);
  await goToStep('Prestations');
  expect(footerLast()).toHaveTextContent('Suivant');
  expect(getComputedStyle(screen.getByRole('button', { name: 'Plus 15 minutes' })).minHeight).toBe('44px');
  await goToStep('Options');
  expect(getComputedStyle(await screen.findByRole('button', { name: 'Autre article' })).minHeight).toBe('44px');
  await goToStep('Récapitulatif');
  expect(footerLast()).toHaveTextContent('Valider et terminer');
  expect(getComputedStyle(screen.getByRole('button', { name: 'CB / Chèque' })).minHeight).toBe('44px');
});

test('a centred dialog from sm up, with no sticky bar needed', async () => {
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  expect((await screen.findByRole('dialog')).className).not.toMatch(/MuiDialog-paperFullScreen/);
});

test('a caller the server does not let write sees the visit read-only with the server\'s reason, and can only close', async () => {
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload({ access: { writable: false, reason: 'Arrivée : le jour de la séance seulement.', reception: true } }));
  render(<ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} />);
  await goToStep('Prestations');
  expect(await screen.findByText('Arrivée : le jour de la séance seulement.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Plus 15 minutes' })).toBeNull();
  await goToStep('Récapitulatif');
  expect(screen.queryByRole('button', { name: 'CB / Chèque' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Fermer' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Valider et terminer' })).toBeNull();
});
