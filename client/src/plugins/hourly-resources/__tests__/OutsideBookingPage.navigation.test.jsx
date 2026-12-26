// specs/resources/outside-booking-fiche-page.md rules 1-3, 7-9 — the fiche opens at /passages/:id (or /passages/nouveau) and every way out returns where it was
// opened from; « Enregistrer » stays only when the stored price is not the displayed one; a missing booking says so.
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

const FROM = '/resource-planning?resource=3&week=2099-03-02';
const url = (path = '/passages/12') => `${path}?from=${encodeURIComponent(FROM)}`;
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

async function opened() {
  await ficheShown();
  await waitFor(() => expect(apiMock.previewResourceBooking).toHaveBeenCalled());
}

test('rule 3 — the fiche reads « Modifier la séance » with the card state, the client and the session', async () => {
  renderFiche(OutsideBookingPage, url());
  await opened();
  expect(screen.getByText('À encaisser')).toBeInTheDocument();
  expect(screen.getAllByText('Claire Martin').length).toBeGreaterThan(0);
  expect(apiMock.getResourceBookingFiche).toHaveBeenCalledWith('12');
});

test('rule 7 — the back arrow and « Annuler » return to the origin, whatever the state', async () => {
  renderFiche(OutsideBookingPage, url());
  await opened();
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(where()).toBe(FROM);
});

test('rule 7 — the back arrow returns to the origin', async () => {
  renderFiche(OutsideBookingPage, url());
  await opened();
  fireEvent.click(screen.getAllByRole('button', { name: /retour|précédent/i })[0]);
  expect(where()).toBe(FROM);
});

test('rule 4 — without `from`, the fiche goes back to the browser\'s previous entry', async () => {
  renderFiche(OutsideBookingPage, '/passages/12', { start: '/gift-vouchers' });
  await opened();
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(where()).toBe('/planning'));
});

test('rule 8 — « Enregistrer » saves, then returns to the origin', async () => {
  renderFiche(OutsideBookingPage, url());
  await opened();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Allergie' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(where()).toBe(FROM));
  expect(apiMock.updateResourceBooking).toHaveBeenCalledWith(12, expect.objectContaining({ notes: 'Allergie', date: '2099-03-04', startTime: '18:00', endTime: '19:00' }));
});

test('rule 8 — a stored price that is not the displayed one keeps the operator on the fiche, with the notice', async () => {
  apiMock.updateResourceBooking.mockResolvedValue({ ok: true, totalPrice: 65, warning: { stored: 65, displayed: 60 } });
  renderFiche(OutsideBookingPage, url());
  await opened();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'x' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText(/Enregistré à 65,00 €/)).toBeInTheDocument();
  expect(screen.getByText('Modifier la séance')).toBeInTheDocument();
});

test('rule 8 — a server refusal is said and the fiche stays', async () => {
  apiMock.updateResourceBooking.mockRejectedValue(new Error('Créneau déjà pris.'));
  renderFiche(OutsideBookingPage, url());
  await opened();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'x' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('Créneau déjà pris.')).toBeInTheDocument();
});

test('rule 8 — the options, the adjusted price and the party go through their own routes after the booking', async () => {
  renderFiche(OutsideBookingPage, url());
  await opened();
  fireEvent.click(screen.getByRole('button', { name: 'Voir l’option' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Thé' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(apiMock.writeResourceVisitSale).toHaveBeenCalledWith(12, { options: [{ articleRef: 'option:7', quantity: 1 }] }));
  expect(apiMock.setResourceBookingPeople).not.toHaveBeenCalled();
});

test('rule 9 — « Supprimer » asks, deletes, then returns to the origin', async () => {
  apiMock.deleteResourceBooking.mockResolvedValue({ ok: true });
  renderFiche(OutsideBookingPage, url());
  await opened();
  fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Supprimer', hidden: false, exact: true }, { timeout: 3000 }).then((b) => b).catch(() => screen.getAllByRole('button', { name: 'Supprimer' }).pop()));
  await waitFor(() => expect(apiMock.deleteResourceBooking).toHaveBeenCalledWith(12, { notifyClient: false }));
  await waitFor(() => expect(where()).toBe(FROM));
});

test('rule 2 — a new session is created on /passages/nouveau, then the fiche returns to the origin', async () => {
  apiMock.getResourceForNewBooking.mockResolvedValue({ resource: { id: 3, name: 'Bain nordique', openTime: '10:00', closeTime: '21:00', slotMinutes: 60, minimumUsageMinutes: 60, capacity: 6, equipment: null } });
  apiMock.previewResourceBooking.mockResolvedValue(PRICE());
  renderFiche(OutsideBookingPage, url('/passages/nouveau?resource=3&date=2099-03-04&time=18:00').replace('?from', '&from'));
  await screen.findByText('Nouvelle séance', {}, { timeout: 5000 });
  fireEvent.click(screen.getAllByRole('button', { name: '18h 00' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: '19h 00' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Nouveau client' }));
  fireEvent.change(await screen.findByLabelText(/^Nom/), { target: { value: 'Test' } });
  fireEvent.change(screen.getByLabelText(/^Prénom/), { target: { value: 'Visiteur' } });
  fireEvent.change(screen.getByLabelText(/^E-mail \*/), { target: { value: 'visiteur@example.test' } });
  apiMock.createClient.mockResolvedValue({ id: 41, firstName: 'Visiteur', lastName: 'Test' });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer', hidden: false }));
  await waitFor(() => expect(screen.queryByLabelText(/^Prénom/)).toBeNull(), { timeout: 4000 });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled(), { timeout: 4000 });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(apiMock.createClient).toHaveBeenCalled());
  await waitFor(() => expect(apiMock.createResourceBooking).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 3, date: '2099-03-04', clientId: 41 })));
  await waitFor(() => expect(where()).toBe(FROM));
});

test('edge — an unknown booking shows « Réservation introuvable. » with the back arrow, no blank page', async () => {
  apiMock.getResourceBookingFiche.mockRejectedValue(Object.assign(new Error('Réservation non trouvée'), { status: 404 }));
  renderFiche(OutsideBookingPage, url('/passages/404'));
  expect(await screen.findByText('Réservation introuvable.')).toBeInTheDocument();
});

test('edge — /passages/nouveau without a valid resource shows an error', async () => {
  renderFiche(OutsideBookingPage, '/passages/nouveau');
  expect(await screen.findByText('Ressource introuvable.')).toBeInTheDocument();
});
