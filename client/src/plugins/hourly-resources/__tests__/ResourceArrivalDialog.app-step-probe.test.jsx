// specs/guest-app/guest-app-link-email.md rule 3 — the app step is decided once, before the operator leaves « Arrivée »: « Commencer » waits for the availability probe, so the step never jumps
// into the list (and the « n sur N » counter never changes) after the operator started.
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

test.skipIf(lacksPlugins(['guest-app']))('rule 3 — « Commencer » stays off until the probe answered, then the step is in the list', async () => {
  enabled.add('guest-app');
  let answer;
  guestAppApi.getBathLink.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  renderDialog();
  const start = await screen.findByRole('button', { name: 'Commencer' });
  await waitFor(() => expect(guestAppApi.getBathLink).toHaveBeenCalled());
  expect(start).toBeDisabled();
  fireEvent.click(start);
  expect(stepTitle()).not.toBe('QR Code de l’application « Mon bain »');
  expect(screen.queryByAltText('QR du lien Mon bain')).toBeNull();
  answer(LINK);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Commencer' })).toBeEnabled());
  expect(screen.getByText('1 sur 5')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Commencer' }));
  expect(await screen.findByAltText('QR du lien Mon bain')).toBeInTheDocument();
});

test.skipIf(lacksPlugins(['guest-app']))('rule 3 — a probe that fails still releases « Commencer », with the four steps of today', async () => {
  enabled.add('guest-app');
  guestAppApi.getBathLink.mockRejectedValue(new Error('refusé'));
  renderDialog();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Commencer' })).toBeEnabled());
  expect(screen.getByText('1 sur 4')).toBeInTheDocument();
});

test('rule 3 — with the guest app off nothing is awaited: « Commencer » is on at once', async () => {
  renderDialog();
  expect(await screen.findByRole('button', { name: 'Commencer' })).toBeEnabled();
});
