// specs/resources/outside-booking-fiche-page.md rule 12 (reading 2026-12-10, loop Dec2 round 3 hourly-resources-d2) — the fiche shows and offers the stored slot as stored: opening
// moved after the stored start, or a minimum raised above the stored length, never blanks or greys the stored times.
import React from 'react';
import { vi } from 'vitest';
import { screen, within, fireEvent } from '@testing-library/react';
import { apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia, FICHE } from './outsideBookingFixtures';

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

const serve = (booking, resource) => apiMock.getResourceBookingFiche.mockResolvedValue({
  fiche: { ...FICHE, booking: { ...FICHE.booking, ...booking }, resource: { ...FICHE.resource, ...resource } },
});

test('a stored 08:00-09:00 with the opening moved to 10:00 reads 08:00 and 09:00', async () => {
  serve({ startTime: '08:00', endTime: '09:00' }, { openTime: '10:00' });
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  expect(screen.getByRole('combobox', { name: 'Heure de début' })).toHaveTextContent('08:00');
  expect(screen.getByRole('combobox', { name: 'Heure de fin' })).toHaveTextContent('09:00');
});

test('a stored end greyed by a raised minimum is pickable again', async () => {
  serve({ startTime: '18:00', endTime: '19:00' }, { minimumUsageMinutes: 120 });
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Heure de fin' }));
  const list = await screen.findByRole('listbox');
  expect(within(list).getByRole('option', { name: '19:00' })).not.toHaveAttribute('aria-disabled', 'true');
  expect(within(list).getByRole('option', { name: '20:00' })).not.toHaveAttribute('aria-disabled', 'true');
});

test('a stored time stays subject to end-after-start: stored 18:00-19:00, end 20:00, start 19:00 greys the end 19:00', async () => {
  serve({ startTime: '18:00', endTime: '19:00' }, {});
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  const pick = async (name, option) => {
    fireEvent.mouseDown(screen.getByRole('combobox', { name }));
    fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }));
  };
  await pick('Heure de fin', '20:00');
  await pick('Heure de début', '19:00');
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Heure de fin' }));
  const list = await screen.findByRole('listbox');
  expect(within(list).getByRole('option', { name: '19:00' })).toHaveAttribute('aria-disabled', 'true');
});
