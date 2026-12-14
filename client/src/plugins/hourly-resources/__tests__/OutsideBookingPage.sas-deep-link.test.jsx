// specs/resources/resource-ignition-and-session-push.md rule 8 — the session-start push targets `/passages/:id?sas=arrival`: the fiche opens the
// visit's arrival SAS, then clears the param (history replace) so a refresh does not reopen it. Same helper as the planning's deep link.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router';
import {
  apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia, FICHE,
} from './outsideBookingFixtures';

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
vi.mock('../ResourceDepartureDialog', () => ({ default: () => null }));
vi.mock('../ResourceArrivalDialog', () => ({
  default: (props) => <div data-testid="arrival-dialog">{props.bookingId}</div>,
}));

import OutsideBookingPage from '../OutsideBookingPage';

function PageWithSearch() {
  const { search } = useLocation();
  return (
    <>
      <OutsideBookingPage />
      <div data-testid="search">{search}</div>
    </>
  );
}

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

const open = async (query) => {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: FICHE });
  renderFiche(PageWithSearch, `/passages/12${query}`);
  await ficheShown();
};

test('rule 8 — ?sas=arrival opens the arrival SAS of the session, then clears the param and keeps the others', async () => {
  await open('?sas=arrival&from=%2Fplanning');
  expect(await screen.findByTestId('arrival-dialog')).toHaveTextContent('12');
  await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?from=%2Fplanning'));
  expect(screen.getByTestId('search').textContent).not.toMatch(/sas=/);
});

test('rule 8 — without the param the SAS stays closed', async () => {
  await open('');
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
});

test('rule 8 — only the arrival is opened from this page: ?sas=departure does nothing', async () => {
  await open('?sas=departure');
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
  expect(screen.getByTestId('search')).toHaveTextContent('sas=departure');
});
