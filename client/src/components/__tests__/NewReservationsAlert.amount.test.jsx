// specs/planning/dashboard-ical-new-reservations.md rules 18-20 — a row prints the amount and the status the server wrote;
// a row without them is drawn as before.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getNewReservations: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import NewReservationsAlert from '../NewReservationsAlert';

const ATTENTION = { key: 'new-reservations', severity: 'info', count: 2, title: 'Nouvelles réservations', detail: 'Sur les dernières 24 h' };
const row = (id, over = {}) => ({
  kind: 'stay', key: `reservation:${id}`, to: `/reservations/${id}`, reservationId: id, clientName: `Client ${id}`, propertyName: 'Gite',
  platformLabel: 'Site', startDate: '2026-07-10', endDate: '2026-07-13', createdAt: '2026-06-08 09:14:22', ...over, // date-literal-ok: stored values only
});

test('amount and status are drawn; a row without them stays unchanged', async () => {
  dashboardApi.getNewReservations.mockResolvedValue({
    alerts: [row(1, { amountLabel: '540 €', status: { tone: 'success', label: 'Payé' } }), row(2)],
  });
  render(<MemoryRouter><NewReservationsAlert attention={ATTENTION} /></MemoryRouter>);
  const paid = await screen.findByRole('link', { name: 'Ouvrir la fiche de Client 1, 540 €, Payé' });
  expect(paid).toHaveTextContent('540 €');
  expect(paid).toHaveTextContent('Payé');
  const plain = screen.getByRole('link', { name: 'Ouvrir la fiche de Client 2' });
  expect(plain).not.toHaveTextContent('€');
  expect(plain).not.toHaveTextContent('Payé');
  expect(plain.querySelector('.MuiChip-root')).toBeNull();
});
