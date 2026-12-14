// server-test-isolation.md rule 11 — a « nothing shown » check first waits for the answer that could show it.
/**
 * NewReservationsAlert — dashboard card listing every reservation created during the last 24 hours.
 * Renders nothing when empty; each row links to the reservation page; refetches every
 * 5 minutes. See specs/planning/dashboard-ical-new-reservations.md (amended 2026-10-06).
 */

import React from 'react';
import { vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getNewReservations: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import NewReservationsAlert from '../NewReservationsAlert';

// The home's subject this card draws (specs/planning/shell-and-home-day-first.md rule 6 — server-made).
const ATTENTION = { key: 'new-reservations', severity: 'info', count: 2, title: 'Nouvelles réservations', detail: 'Sur les dernières 24 h' };

beforeEach(() => {
  dashboardApi.getNewReservations.mockReset();
});

const row = (over = {}) => ({
  kind: 'stay', key: `reservation:${over.reservationId || 12087}`, to: `/reservations/${over.reservationId || 12087}`,
  reservationId: 12087, clientName: 'Jean Dupont', propertyName: 'Gite',
  platformLabel: 'Airbnb', startDate: '2026-07-10', endDate: '2026-07-13',
  createdAt: '2026-06-08 09:14:22', ...over,
});

test('renders nothing while the API call is pending', () => {
  dashboardApi.getNewReservations.mockReturnValue(new Promise(() => {}));
  const { container } = render(<NewReservationsAlert attention={ATTENTION} />);
  expect(container.firstChild).toBeNull();
});

test('renders nothing when no reservation arrived in the last 24 hours', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({ alerts: [] });
  const { container } = render(<NewReservationsAlert attention={ATTENTION} />);
  await act(() => dashboardApi.getNewReservations.mock.results.at(-1).value);
  expect(container.firstChild).toBeNull();
});

test('renders nothing on API error (never breaks the dashboard)', async () => {
  dashboardApi.getNewReservations.mockRejectedValue(new Error('boom'));
  const { container } = render(<NewReservationsAlert attention={ATTENTION} />);
  await act(() => dashboardApi.getNewReservations.mock.results.at(-1).value.catch(() => {}));
  expect(container.firstChild).toBeNull();
});

test('renders the card with the count + a row per reservation', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({ alerts: [row(), row({ reservationId: 12088, clientName: 'Marie Durand', platformLabel: 'Booking' })] });
  render(<NewReservationsAlert attention={ATTENTION} />);
  expect(await screen.findByText('Nouvelles réservations')).toBeInTheDocument();
  expect(screen.getByText('Sur les dernières 24 h')).toBeInTheDocument();
  expect(screen.getAllByText(/^Arrivée /)).toHaveLength(2);
  expect(screen.getByText(/Jean Dupont · Gite/)).toBeInTheDocument();
  expect(screen.getByText(/Marie Durand/)).toBeInTheDocument();
});

test('each row is a link to its fiche, back to the home (specs/planning/mobile-dashboard-exercise-cash.md rule 6)', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({ alerts: [row()] });
  render(<NewReservationsAlert attention={ATTENTION} />);
  const link = await screen.findByRole('link', { name: 'Ouvrir la fiche de Jean Dupont' });
  expect(link).toHaveAttribute('href', '/reservations/12087?from=%2F');
  expect(link).toHaveTextContent(/Jean Dupont · Gite/);
});

test('rule 10 — refetches every 5 minutes so the list follows the 24-hour window', async () => {
  vi.useFakeTimers();
  try {
    dashboardApi.getNewReservations.mockResolvedValueOnce({ alerts: [row()] }).mockResolvedValueOnce({ alerts: [] });
    const { container } = render(<NewReservationsAlert attention={ATTENTION} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText(/Jean Dupont · Gite/)).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(dashboardApi.getNewReservations).toHaveBeenCalledTimes(2);
    expect(container.firstChild).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
