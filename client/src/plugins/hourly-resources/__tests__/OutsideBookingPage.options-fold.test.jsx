// specs/resources/outside-booking-fiche-page.md rule 26 — on a stored booking only the options it carries stay in view; the others fold.
import React from 'react';
import { vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { FICHE, apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia } from './outsideBookingFixtures';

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

const TEA = FICHE.options[0];
const withOptions = (options) => apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: { ...FICHE, options } });

test('a stored booking shows the options it carries and folds the others behind « Voir l’autre »', async () => {
  withOptions([{ ...TEA, articleRef: 'option:8', label: 'Bière', selected: true, quantity: 1 }, TEA]);
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  expect(screen.getByRole('switch', { name: 'Bière' })).toBeChecked();
  expect(screen.queryByRole('switch', { name: 'Thé' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Voir l’autre' }));
  expect(screen.getByRole('switch', { name: 'Thé' })).toBeInTheDocument();
});

test('a stored booking with no option folds them all behind « Voir les 2 options »', async () => {
  withOptions([TEA, { ...TEA, articleRef: 'option:8', label: 'Bière' }]);
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  expect(screen.queryByRole('switch')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Voir les 2 options' }));
  expect(screen.getAllByRole('switch')).toHaveLength(2);
});
