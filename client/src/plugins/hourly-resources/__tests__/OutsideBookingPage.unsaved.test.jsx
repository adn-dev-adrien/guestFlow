// specs/resources/outside-booking-fiche-page.md rule 10 — the unsaved-changes guard of the reservation fiche: back arrow and « Annuler » ask, « Rester » stays,
// « Quitter sans enregistrer » leaves, a clean fiche leaves at once.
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

const FROM = '/planning';
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

async function dirty() {
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/resource-planning')}`);
  await ficheShown();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'modifié' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
}

test('« Annuler » on a dirty fiche asks first; « Rester » keeps the fiche', async () => {
  await dirty();
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(await screen.findByRole('button', { name: /Rester/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Rester/ }));
  expect(screen.getByText('Modifier la séance')).toBeInTheDocument();
});

test('« Quitter sans enregistrer » leaves to the origin without saving', async () => {
  await dirty();
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  fireEvent.click(await screen.findByRole('button', { name: /Quitter sans enregistrer/ }));
  await waitFor(() => expect(where()).toBe('/resource-planning'));
  expect(apiMock.updateResourceBooking).not.toHaveBeenCalled();
});

test('a clean fiche leaves at once, with no prompt', async () => {
  renderFiche(OutsideBookingPage, '/passages/12?from=%2Fplanning');
  await ficheShown();
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(where()).toBe(FROM);
});
