// specs/resources/outside-booking-fiche-page.md rules 22-23, 26 — the fiche of a booking to create looks like the reservation fiche: the « Options » card is there and what is switched on is
// written through the sale route right after the booking (one save); a refusal of the sale keeps the created booking open with the reason. « Nouveau client » and the chip of a registered
// client open the reservation fiche's client dialog (the visitor of before is gone: specs/resources/outside-booking-client-record.md rule 5).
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
vi.mock('../ResourceArrivalDialog', () => ({ default: () => null }));

import OutsideBookingPage from '../OutsideBookingPage';

const FROM = '/resource-planning?resource=3&week=2099-03-02';
const NEW_URL = `/passages/nouveau?resource=3&date=2099-03-04&time=18:00&from=${encodeURIComponent(FROM)}`;
const where = () => screen.getByTestId('where').textContent;
const PROPOSED = [{
  articleRef: 'option:7', label: 'Thé', priceRule: { unitCents: 400, unitLabel: 'l’unité' }, max: 9, proposed: true, selected: false, quantity: 0, offered: false, lineId: null, totalCents: 0, status: null, statusLabel: null, settledCents: 0,
}];

beforeEach(() => {
  resetApi();
  mockMatchMedia();
  apiMock.getResourceForNewBooking.mockResolvedValue({ resource: { id: 3, name: 'Bain nordique', openTime: '10:00', closeTime: '21:00', slotMinutes: 60, minimumUsageMinutes: 60, capacity: 6, equipment: null } });
  apiMock.getResourceProposedOptions.mockResolvedValue({ options: PROPOSED });
});
afterEach(() => { delete window.matchMedia; });

async function openedNew() {
  renderFiche(OutsideBookingPage, NEW_URL);
  await screen.findByText('Nouvelle séance', {}, { timeout: 5000 });
  await screen.findByRole('switch', { name: 'Thé' });
}
async function fillAndSave() {
  fireEvent.click(screen.getAllByRole('button', { name: '18h 00' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: '19h 00' })[0]);
  fireEvent.click(screen.getByRole('switch', { name: 'Thé' }));
  fireEvent.click(screen.getByRole('button', { name: 'Nouveau client' }));
  fireEvent.change(await screen.findByLabelText(/^Nom/), { target: { value: 'Test' } });
  fireEvent.change(screen.getByLabelText(/^Prénom/), { target: { value: 'Visiteur' } });
  fireEvent.change(screen.getByLabelText(/^E-mail \*/), { target: { value: 'visiteur@example.test' } });
  apiMock.createClient.mockResolvedValue({ id: 41, firstName: 'Visiteur', lastName: 'Test' });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(screen.queryByLabelText(/^Prénom/)).toBeNull(), { timeout: 4000 });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled(), { timeout: 4000 });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
}

test('rule 26 — « Options » is on the fiche of a booking to create, and the preview carries the options switched on', async () => {
  await openedNew();
  expect(apiMock.getResourceProposedOptions).toHaveBeenCalledWith(3);
  expect(screen.getByText('Options')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: '18h 00' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: '19h 00' })[0]);
  fireEvent.click(screen.getByRole('switch', { name: 'Thé' }));
  await waitFor(() => expect(apiMock.previewResourceBooking).toHaveBeenLastCalledWith(expect.objectContaining({ options: [{ articleRef: 'option:7', quantity: 1 }] }), expect.anything()));
});

test('rule 26 — one save: the booking is created, then the options go through the sale route, then the fiche returns', async () => {
  apiMock.previewResourceBooking.mockResolvedValue(PRICE());
  await openedNew();
  await fillAndSave();
  await waitFor(() => expect(apiMock.writeResourceVisitSale).toHaveBeenCalledWith(99, { options: [{ articleRef: 'option:7', quantity: 1 }] }));
  expect(apiMock.createClient).toHaveBeenCalledTimes(1);
  expect(apiMock.createResourceBooking).toHaveBeenCalledWith(expect.objectContaining({ clientId: 41 }));
  await waitFor(() => expect(where()).toBe(FROM));
});

test('rule 8 — a sale refusal keeps the created booking open at /passages/<id> with the reason', async () => {
  apiMock.writeResourceVisitSale.mockRejectedValue(new Error('Option inconnue pour cette ressource.'));
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: { ...FICHE, booking: { ...FICHE.booking, id: 99 } } });
  await openedNew();
  await fillAndSave();
  expect(await screen.findByText(/Séance créée, mais option inconnue pour cette ressource\./, {}, { timeout: 4000 })).toBeInTheDocument();
  expect(screen.getByText('Modifier la séance')).toBeInTheDocument();
});

test('rule 23 — the chip of a registered client opens the client dialog (no trip to the Clients page)', async () => {
  const registered = { ...FICHE, booking: { ...FICHE.booking, clientId: 5, firstName: 'Anne', lastName: 'Durand' } };
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: registered });
  apiMock.getClient.mockResolvedValue({ id: 5, firstName: 'Anne', lastName: 'Durand', email: '', phone: '0611111111' });
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent(FROM)}`);
  await ficheShown();
  fireEvent.click(screen.getByRole('button', { name: /Anne Durand/ }));
  expect(await screen.findByLabelText(/^Prénom/)).toHaveValue('Anne');
  expect(apiMock.getClient).toHaveBeenCalledWith(5);
  expect(screen.getByText('Modifier la fiche client')).toBeInTheDocument();
});
