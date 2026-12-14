// specs/resources/outside-booking-fiche-page.md rules 7, 10 — a successful « Enregistrer » on a fiche opened without `?from=` leaves by the browser's back entry: the guard must not mistake that
// leaving for unsaved edits (the form is still dirty when it happens), so no « modifications non enregistrées » appears.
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

test('rule 10 — saving a fiche opened without `from` is not an unsaved leaving', async () => {
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'modifié' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  const beforeBack = window.__guestflowBeforeBack;
  expect(typeof beforeBack).toBe('function');
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(apiMock.updateResourceBooking).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Modifier la séance')).toBeNull());
  // The browser's back entry that `goBack` pushed asks the guard: it must let the page go.
  expect(beforeBack()).toBeNull();
  expect(screen.queryByRole('button', { name: /Quitter sans enregistrer/ })).toBeNull();
});
