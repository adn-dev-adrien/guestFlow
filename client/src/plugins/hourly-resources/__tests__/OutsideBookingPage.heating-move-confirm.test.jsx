// specs/guest-app/guest-bath-session-move.md rule 8 — the fiche of an outside booking: a save answered 409 SESSION_MOVE_LOCKED opens the confirmation
// « Déplacer quand même » / « Annuler »; confirmed, the save goes again with `confirmHeatingMove: true`; cancelled, nothing more is sent and the form keeps what was typed.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia } from './outsideBookingFixtures';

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

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

const locked = () => Object.assign(new Error('Le bain est déjà en chauffe : l’heure ne peut plus être changée.'), { code: 'SESSION_MOVE_LOCKED', status: 409 });
async function edit() {
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'modifié' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
}

test('confirmed: the save goes again carrying confirmHeatingMove', async () => {
  apiMock.updateResourceBooking.mockRejectedValueOnce(locked());
  await edit();
  fireEvent.click(await screen.findByRole('button', { name: 'Déplacer quand même' }));
  await waitFor(() => expect(apiMock.updateResourceBooking).toHaveBeenCalledTimes(2));
  expect(apiMock.updateResourceBooking.mock.calls[0][1].confirmHeatingMove).toBeUndefined();
  expect(apiMock.updateResourceBooking.mock.calls[1][1].confirmHeatingMove).toBe(true);
});

test('cancelled: nothing more is sent, the typed note stays', async () => {
  apiMock.updateResourceBooking.mockRejectedValueOnce(locked());
  await edit();
  fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Déplacer quand même' })).toBeNull());
  expect(apiMock.updateResourceBooking).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Notes')).toHaveValue('modifié');
});

test('« Enregistrer et quitter » refused then confirmed still leaves afterwards', async () => {
  apiMock.updateResourceBooking.mockRejectedValueOnce(locked());
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/resource-planning')}`);
  await ficheShown();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'modifié' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  fireEvent.click(await screen.findByRole('button', { name: /Enregistrer et quitter/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Déplacer quand même' }));
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/resource-planning'));
});
