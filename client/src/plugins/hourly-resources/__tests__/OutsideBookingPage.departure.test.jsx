// specs/resources/outside-booking-fiche-page.md rule 40 — the fiche's bar carries « Départ » / « Revoir le départ » (info) beside « Accueil » once the visit is arrived; not before.
import React from 'react';
import { vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import {
  apiMock, resetApi, renderFiche, mockMatchMedia, FICHE,
} from './outsideBookingFixtures';

vi.mock('../../../api', async () => ({ __esModule: true, default: (await import('./outsideBookingFixtures')).apiMock }));
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: () => null }));
const departure = vi.hoisted(() => ({ props: null }));
vi.mock('../ResourceDepartureDialog', () => ({
  default: (props) => { departure.props = props; return <div data-testid="departure-dialog">{props.bookingId}</div>; },
}));

import OutsideBookingPage from '../OutsideBookingPage';

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

const load = async (booking) => {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: { ...FICHE, booking: { ...FICHE.booking, ...booking } } });
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/planning')}`);
  await screen.findByText('Modifier la séance', {}, { timeout: 5000 });
};

test('rule 40 — before the arrival the bar has « Accueil » and no « Départ »', async () => {
  await load({ arrivalSasDone: false });
  expect(screen.getByRole('button', { name: 'Accueil' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Départ' })).toBeNull();
});

test('rule 40 — once arrived the bar adds « Départ », which opens the departure SAS; its completion reads the fiche again', async () => {
  await load({ arrivalSasDone: true });
  fireEvent.click(screen.getByRole('button', { name: 'Départ' }));
  expect(screen.getByTestId('departure-dialog')).toHaveTextContent('12');
  apiMock.getResourceBookingFiche.mockClear();
  departure.props.onDone();
  await waitFor(() => expect(apiMock.getResourceBookingFiche).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByTestId('departure-dialog')).toBeNull());
});

test('rule 40 — once departed: « Revoir le départ » and the « Parti » badge', async () => {
  await load({ arrivalSasDone: true, departureSasDone: true });
  expect(screen.getByRole('button', { name: 'Revoir le départ' })).toBeInTheDocument();
  expect(screen.getByText('Parti')).toBeInTheDocument();
});
