// specs/payments/payment-link-lifecycle.md rules 40, 41 and 49 — the closure dialog asks the server what the closure
// would meet as soon as the logement and both dates are set, shows the red and amber lines with « Ouvrir »,
// keeps Save enabled, and renders the lists a refused save answers.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true, calendarApi: {
    getAbsences: vi.fn(), getEstablishmentClosures: vi.fn(),
    getClosureConflicts: vi.fn(),
    updateEstablishmentClosure: vi.fn(),
    createEstablishmentClosure: vi.fn(),
  },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { CLOSURE, NONE, media, ClosuresSection } from './establishmentClosuresFixtures';

const REQUEST = { reservationId: 12, linkId: 41, kind: 'devis', label: 'Devis D-2026-118 · Ana Test', detail: '840,00 € · lien valable jusqu’au 01/11 à 06:00', url: '/reservations/new?mode=devis&devisId=12' };
const DEVIS = { reservationId: 13, label: 'Devis D-2026-121 · Bo Test', detail: 'Gîte · 14/11 → 16/11 · aucun lien en cours', url: '/reservations/new?mode=devis&devisId=13' };
const RESA = { id: 7, label: '22341 · Cy Test · 02/11 → 05/11', detail: 'Gîte', url: '/reservations/7' };

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getEstablishmentClosures.mockResolvedValue([CLOSURE]);
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte' }]);
});
afterEach(() => { window.matchMedia = orig; });

async function openClosure() {
  render(<MemoryRouter><DialogProvider><ClosuresSection /></DialogProvider></MemoryRouter>);
  fireEvent.click(await screen.findByText('Travaux'));
  return screen.findByRole('dialog');
}

test('rules 41, 49: logement and dates set → the server is asked; amber lines with « Ouvrir », Save disabled while a request stands', async () => {
  calendarApi.getClosureConflicts.mockResolvedValue({ ...NONE, requests: [REQUEST], devis: [DEVIS] });
  const dialog = await openClosure();
  await waitFor(() => expect(calendarApi.getClosureConflicts).toHaveBeenCalledWith({ propertyId: 1, startDate: CLOSURE.startDate, endDate: CLOSURE.endDate }));
  const red = await within(dialog).findByRole('alert');
  const amber = within(dialog).getByRole('status');
  expect(within(red).getByText('Demande de paiement en cours sur ces dates : la retirer avant d’enregistrer la fermeture.')).toBeInTheDocument();
  expect(within(amber).getByText('Devis en cours sur ces dates.')).toBeInTheDocument();
  expect(within(red).getByText(REQUEST.detail)).toBeInTheDocument();
  const open = within(red).getByRole('link', { name: `Ouvrir : ${REQUEST.label}` });
  expect(open).toHaveAttribute('href', REQUEST.url);
  expect(open).toHaveAttribute('target', '_blank');
  expect(within(amber).getByRole('link', { name: `Ouvrir : ${DEVIS.label}` })).toHaveAttribute('href', DEVIS.url);
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
});

test('rule 40: a reservation on the dates is a red line, each stay linked', async () => {
  calendarApi.getClosureConflicts.mockResolvedValue({ ...NONE, reservations: [RESA] });
  const dialog = await openClosure();
  const red = await within(dialog).findByRole('alert');
  expect(within(red).getByText('Réservation sur ces dates : fermeture impossible.')).toBeInTheDocument();
  expect(within(red).getByRole('link', { name: `Ouvrir : ${RESA.label}` })).toHaveAttribute('href', '/reservations/7');
});

test('rule 41: a save refused for open requests shows the refusal on their line, and the dialog stays open', async () => {
  calendarApi.getClosureConflicts.mockResolvedValue(NONE);
  calendarApi.updateEstablishmentClosure.mockRejectedValue(Object.assign(new Error('x'), {
    code: 'OPEN_PAYMENT_REQUEST',
    error: 'Demande de paiement en cours sur ces dates : la retirer avant d’enregistrer la fermeture.',
    requests: [REQUEST],
  }));
  const dialog = await openClosure();
  await waitFor(() => expect(calendarApi.getClosureConflicts).toHaveBeenCalled());
  await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
  const red = await within(dialog).findByRole('alert');
  expect(within(red).getByText('Demande de paiement en cours sur ces dates : la retirer avant d’enregistrer la fermeture.')).toBeInTheDocument();
  expect(within(red).getByRole('link', { name: `Ouvrir : ${REQUEST.label}` })).toBeInTheDocument();
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

test('rule 40: a save refused over a reservation renders its list', async () => {
  calendarApi.getClosureConflicts.mockResolvedValue(NONE);
  calendarApi.updateEstablishmentClosure.mockRejectedValue(Object.assign(new Error('x'), {
    code: 'RESERVATION_OVERLAP', error: 'Réservation sur ces dates : fermeture impossible.', reservations: [RESA],
  }));
  const dialog = await openClosure();
  await waitFor(() => expect(calendarApi.getClosureConflicts).toHaveBeenCalled());
  await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
  const red = await within(dialog).findByRole('alert');
  expect(within(red).getAllByText('Réservation sur ces dates : fermeture impossible.')).toHaveLength(1);
  expect(within(red).getByRole('link', { name: `Ouvrir : ${RESA.label}` })).toBeInTheDocument();
});

test('rule 41: back on the tab the lines are asked again (a request withdrawn meanwhile disappears)', async () => {
  calendarApi.getClosureConflicts.mockResolvedValueOnce({ ...NONE, requests: [REQUEST] }).mockResolvedValue(NONE);
  const dialog = await openClosure();
  await within(dialog).findByRole('alert');
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
  expect(calendarApi.getClosureConflicts).toHaveBeenCalledTimes(2);
});

test('phone: « Ouvrir » stays in the same tab', async () => {
  window.matchMedia = media(true);
  calendarApi.getClosureConflicts.mockResolvedValue({ ...NONE, devis: [DEVIS] });
  const dialog = await openClosure();
  const link = await within(dialog).findByRole('link', { name: `Ouvrir : ${DEVIS.label}` });
  expect(link).not.toHaveAttribute('target');
});
