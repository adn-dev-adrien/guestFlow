// specs/resources/outside-booking-fiche-page.md rules 11, 12, 27 — the actions of a stored booking: « Accueil » opens the mini SAS on top of the fiche,
// « Client absent » is confirmed and read again, a paid booking cannot be deleted, the legacy payment can be taken back, the party and the price preview
// follow the server (the draft is the price-relevant state only, a refused range says why).
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { apiMock, FICHE, PRICE, resetApi, renderFiche, ficheShown, mockMatchMedia } from './outsideBookingFixtures';

const apiDomains = await vi.hoisted(async () => (await import('../../../__tests__/apiDomainMocks')).apiDomainMocks(async () => ({ __esModule: true, default: (await import('./outsideBookingFixtures')).apiMock })));
vi.mock('../../../services/settingsApi', () => apiDomains.settings());
vi.mock('../../../services/clientsApi', () => apiDomains.clients());
vi.mock('../../../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../../../services/pricingApi', () => apiDomains.pricing());
vi.mock('../../../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../../../services/paymentsApi', () => apiDomains.payments());
vi.mock('../../../services/financeApi', () => apiDomains.finance());
vi.mock('../../../services/emailsApi', () => apiDomains.emails());
vi.mock('../../../services/devisApi', () => apiDomains.devis());
vi.mock('../../../services/calendarApi', () => apiDomains.calendar());
vi.mock('../../../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../../../services/pluginsApi', () => apiDomains.plugins());
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: ({ bookingId }) => <div data-testid="arrival-dialog">{bookingId}</div> }));

import OutsideBookingPage from '../OutsideBookingPage';

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });
const open = async (fiche = FICHE) => {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche });
  renderFiche(OutsideBookingPage, '/passages/12?from=%2Fplanning');
  await ficheShown();
};

test('rule 11 — « Accueil » opens the visit\'s mini SAS on top of the fiche; « Revoir l\'accueil » once arrived', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  expect(screen.getByTestId('arrival-dialog')).toHaveTextContent('12');
});

test('rule 11 — an arrived visit reads « Revoir l\'accueil » and the « Arrivé » badge', async () => {
  await open({ ...FICHE, booking: { ...FICHE.booking, arrivalSasDone: true } });
  expect(screen.getByRole('button', { name: 'Revoir l’accueil' })).toBeInTheDocument();
  expect(screen.getByText('Arrivé')).toBeInTheDocument();
});

test('rule 12 — « Client absent » is confirmed, sent, and the fiche is read again', async () => {
  apiMock.markResourceNoShow.mockResolvedValue({ booking: {} });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Client absent' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirmer' }));
  await waitFor(() => expect(apiMock.markResourceNoShow).toHaveBeenCalledWith(12));
  await waitFor(() => expect(apiMock.getResourceBookingFiche).toHaveBeenCalledTimes(2));
});

test('rule 12 — a row the server does not offer « Client absent » for has no such action', async () => {
  await open({ ...FICHE, booking: { ...FICHE.booking, actions: { noShow: false } } });
  expect(screen.queryByRole('button', { name: 'Client absent' })).toBeNull();
});

test('rule 12 — a paid booking cannot be deleted', async () => {
  await open({ ...FICHE, booking: { ...FICHE.booking, paid: true } });
  expect(screen.getByRole('button', { name: 'Supprimer' })).toBeDisabled();
});

test('rule 12 — « Retirer le paiement », confirmed, takes the legacy payment back', async () => {
  apiMock.clearResourceBookingPayment.mockResolvedValue({});
  await open({
    ...FICHE,
    booking: { ...FICHE.booking, paid: true, totalPrice: 60, payment: { onTheBooks: true, label: 'CB', paidAt: '2099-03-03', hasCard: true } },
    summary: { ...FICHE.summary, payments: [{ paymentKey: 'booking', label: 'CB', paidAt: '2099-03-03', amountCents: 6000, lineIds: [1] }] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Retirer le paiement' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retirer' }));
  await waitFor(() => expect(apiMock.clearResourceBookingPayment).toHaveBeenCalledWith(12));
});

test('rules 8, 9 — the preview draft is the price-relevant state: no client, no notes; a typed note re-asks nothing', async () => {
  await open();
  await waitFor(() => expect(apiMock.previewResourceBooking).toHaveBeenCalledTimes(1));
  expect(apiMock.previewResourceBooking.mock.calls[0][0]).toEqual(expect.objectContaining({
    resourceId: 3, bookingId: 12, date: '2099-03-04', startTime: '18:00', endTime: '19:00', offeredMinutes: 0, people: 2, options: [],
  }));
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'une note' } });
  await new Promise((r) => setTimeout(r, 400));
  expect(apiMock.previewResourceBooking).toHaveBeenCalledTimes(1);
});

test('rule 14 — a failed preview says « Prix indisponible », blocks the save, and « Réessayer » recovers', async () => {
  apiMock.previewResourceBooking.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }));
  await open();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'x' } });
  expect((await screen.findAllByText('Prix indisponible')).length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  apiMock.previewResourceBooking.mockResolvedValue(PRICE());
  fireEvent.click(screen.getAllByRole('button', { name: 'Réessayer' })[0]);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
});

test('rule 14 — a refusal of the range shows the server\'s message', async () => {
  apiMock.previewResourceBooking.mockRejectedValue(Object.assign(new Error('Créneau fermé.'), { status: 409 }));
  await open();
  expect(await screen.findByText('Créneau fermé.')).toBeInTheDocument();
});

test('rule 25 — the party is a quantity field under « Participants » with the capacity, and travels in the draft', async () => {
  await open();
  expect(screen.getByText('Capacité : 6 personnes')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Augmenter' }));
  await waitFor(() => expect(apiMock.previewResourceBooking).toHaveBeenLastCalledWith(expect.objectContaining({ people: 3 }), expect.anything()));
});

test('a late occupied-slots answer for the previous date is not drawn on the new date', async () => {
  let resolveFirst;
  apiMock.getOccupiedSlots.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }));
  await open();
  apiMock.getOccupiedSlots.mockResolvedValue({ occupiedSlots: [] });
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2099-03-05' } });
  await waitFor(() => expect(apiMock.getOccupiedSlots).toHaveBeenCalledWith(3, '2099-03-05'));
  resolveFirst({ occupiedSlots: [{ id: 5, startTime: '10:00', endTime: '20:00' }] });
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryAllByRole('button', { name: /déjà réservé/ })).toHaveLength(0);
});
