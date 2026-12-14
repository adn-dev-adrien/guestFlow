// specs/planning/dashboard-ical-new-reservations.md (amendment 2026-12-01) — rules 12, 13, 14: a session booked outside any stay
// is a row of the same card, drawn from the server's fields and linked through the path the server wrote.

import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getNewReservations: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import NewReservationsAlert from '../NewReservationsAlert';

const ATTENTION = { key: 'new-reservations', severity: 'info', count: 2, title: 'Nouvelles réservations', detail: 'Sur les dernières 24 h' };

const stay = (over = {}) => ({
  kind: 'stay', key: 'reservation:12087', to: '/reservations/12087', reservationId: 12087, clientName: 'Jean Dupont',
  propertyName: 'Gite', platformLabel: 'Airbnb', startDate: '2026-07-10', endDate: '2026-07-13', createdAt: '2026-06-08 09:14:22', ...over, // date-literal-ok: server-shaped fixture, nothing compares it with today
});
const session = (over = {}) => ({
  kind: 'session', key: 'hourly-resources:41', to: '/passages/41', clientName: 'Claire Martin', propertyName: 'Bain nordique',
  date: '2026-12-02', startTime: '18:00', endTime: '20:00', people: 2, platformLabel: 'Site', createdAt: '2026-12-01 08:00:00', ...over, // date-literal-ok: server-shaped fixture, nothing compares it with today
});

beforeEach(() => { dashboardApi.getNewReservations.mockReset(); });

test('rule 13 — a session row draws its day, slot, people and source', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({ alerts: [session()] });
  render(<NewReservationsAlert attention={ATTENTION} />);
  expect(await screen.findByText('Claire Martin · Bain nordique')).toBeInTheDocument();
  const line = screen.getByText(/18:00 → 20:00/).closest('p');
  expect(line).toHaveTextContent(/mer\.? 2 déc\.? · 18:00 → 20:00 · 2 pers\. · Source : Site/);
  expect(screen.getByText(/^Arrivée /)).toBeInTheDocument();
});

test('rule 13 — the people count is left out when the session has none', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({ alerts: [session({ people: null, platformLabel: 'Direct' })] });
  render(<NewReservationsAlert attention={ATTENTION} />);
  const line = (await screen.findByText(/18:00 → 20:00/)).closest('p');
  expect(line).not.toHaveTextContent('pers.');
  expect(line).toHaveTextContent('Source : Direct');
});

test('rule 14 — a session opens its passage, a stay still opens its fiche', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({ alerts: [session(), stay()] });
  render(<NewReservationsAlert attention={ATTENTION} />);
  expect(await screen.findByRole('link', { name: 'Ouvrir la fiche de Claire Martin' })).toHaveAttribute('href', '/passages/41?from=%2F');
  expect(screen.getByRole('link', { name: 'Ouvrir la fiche de Jean Dupont' })).toHaveAttribute('href', '/reservations/12087?from=%2F');
});

test('rule 12 — the mixed list keeps the server order', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({ alerts: [stay({ key: 'reservation:1', clientName: 'Premier' }), session({ clientName: 'Deuxième' }), stay({ key: 'reservation:2', clientName: 'Troisième' })] });
  render(<NewReservationsAlert attention={ATTENTION} />);
  await screen.findByText(/Deuxième/);
  const names = screen.getAllByRole('link').map((a) => a.getAttribute('aria-label'));
  expect(names).toEqual(['Ouvrir la fiche de Premier', 'Ouvrir la fiche de Deuxième', 'Ouvrir la fiche de Troisième']);
});
