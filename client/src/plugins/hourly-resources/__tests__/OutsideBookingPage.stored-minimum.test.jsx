// specs/resources/resource-supplements-total-server-side.md rule 23 (reading 2026-12-09, loop Dec2 round 2 hourly-resources-c1) — the outside fiche does not block a stored booking shorter than a minimum
// raised since: the stored slot (same day, start and end) is exempt from the minimum, a MOVED slot is judged again; the server stays the authority.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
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

const raised = () => apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: { ...FICHE, resource: { ...FICHE.resource, minimumUsageMinutes: 120 } } });

test('a stored 60 min booking under a minimum raised to 120 saves a note, with no « Durée minimale » message', async () => {
  raised();
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'code portail' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled(), { timeout: 5000 });
  expect(screen.queryByText(/Durée minimale/)).toBeNull();
});

test('a moved slot is judged again: a start moved to a shorter length brings the message and disables Save', async () => {
  raised();
  renderFiche(OutsideBookingPage, '/passages/12');
  await ficheShown();
  // The Save button itself: its name follows the price preview (« Calcul du prix… » while it runs), its disabled state the gate.
  const save = screen.getByTestId('SaveIcon').closest('button');
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'code portail' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Heure de début' }));
  fireEvent.click(await screen.findByRole('option', { name: '18:30' }));
  await screen.findByText(/Durée minimale 120 min requise/, {}, { timeout: 5000 });
  expect(save).toBeDisabled();
});
