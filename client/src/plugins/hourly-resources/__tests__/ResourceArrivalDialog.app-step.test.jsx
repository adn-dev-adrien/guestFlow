// specs/guest-app/guest-app-link-email.md rule 3 — the session's arrival SAS gains a « QR Code de l’application « Mon bain » » step right after « Arrivée », filled by the guest-app plugin through the
// `outsideBooking.arrival.steps` slot: the shared panel (QR, Partager, Ouvrir, Régénérer, Envoyer par e-mail) while the bath link is readable, no step at all when the server refuses it or the plugin is off.
import React from 'react';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceArrivalDialog from '../ResourceArrivalDialog';
import { reservationsApi } from '../../../services/reservationsApi';
import DialogProvider from '../../../components/DialogProvider';
import guestAppApi from '../../guest-app/guestAppApi';
import { lacksPlugins } from '../../sdk/testing';
import { visitPayload, fakeQuote, stepTitle } from './arrivalVisitFixtures';

configure({ asyncUtilTimeout: 5000 });

const enabled = new Set();
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: (id) => enabled.has(id) }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getResourceVisit: vi.fn(),
    quoteResourceVisit: vi.fn(),
    commitResourceVisit: vi.fn(),
    searchResourceVisitArticles: vi.fn(),
    issueResourceBookingInvoice: vi.fn(),
    attachResourceBookingInvoice: vi.fn(),
    updateResourceBooking: vi.fn(),
  },
}));
vi.mock('../../guest-app/guestAppApi', () => ({
  default: { getBathLink: vi.fn(), regenerateBathLink: vi.fn(), sendBathLink: vi.fn() },
}));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

const LINK = { url: 'https://bain.example.test/b/AAAAAAAAAAAAAAAAAAAAAA', qrDataUri: 'data:image/png;base64,AAAA', email: 'claire@example.test' };
const renderDialog = () => render(<DialogProvider><ResourceArrivalDialog open bookingId={5} onClose={() => {}} onDone={() => {}} /></DialogProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  enabled.clear();
  reservationsApi.getResourceVisit.mockResolvedValue(visitPayload());
  reservationsApi.quoteResourceVisit.mockImplementation(fakeQuote());
});

test.skipIf(lacksPlugins(['guest-app']))('rule 3 — the link readable: the step comes right after « Arrivée », with the panel’s four buttons, and counts in « n sur N »', async () => {
  enabled.add('guest-app');
  guestAppApi.getBathLink.mockResolvedValue(LINK);
  renderDialog();
  await screen.findByRole('button', { name: 'Commencer' });
  await waitFor(() => expect(screen.getByText('1 sur 5')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Commencer' }));
  expect(await screen.findByAltText('QR du lien Mon bain')).toBeInTheDocument();
  expect(stepTitle()).toBe('QR Code de l’application « Mon bain »');
  expect(screen.getByText('2 sur 5')).toBeInTheDocument();
  ['Régénérer le lien', 'Envoyer par e-mail'].forEach((name) => expect(screen.getByRole('button', { name })).toBeInTheDocument());
  expect(screen.getByRole('link', { name: 'Ouvrir' })).toHaveAttribute('href', LINK.url);
  expect(guestAppApi.getBathLink).toHaveBeenCalledWith(5);
  fireEvent.click(screen.getByRole('button', { name: 'Suivant' }));
  await waitFor(() => expect(stepTitle()).toBe('Prestations'));
  expect(screen.getByText('3 sur 5')).toBeInTheDocument();
});

test.skipIf(lacksPlugins(['guest-app']))('rule 3 — the server refuses the link (resource outside the app): no step, the four of today', async () => {
  enabled.add('guest-app');
  guestAppApi.getBathLink.mockRejectedValue(Object.assign(new Error('Cette ressource n’est pas dans l’application Mon bain.'), { status: 409 }));
  renderDialog();
  await screen.findByRole('button', { name: 'Commencer' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Commencer' })).toBeEnabled());
  expect(screen.getByText('1 sur 4')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Commencer' }));
  await waitFor(() => expect(stepTitle()).toBe('Prestations'));
});

test('rule 3 — the guest app off: no probe, no step', async () => {
  renderDialog();
  await screen.findByRole('button', { name: 'Commencer' });
  expect(screen.getByText('1 sur 4')).toBeInTheDocument();
  expect(guestAppApi.getBathLink).not.toHaveBeenCalled();
});
