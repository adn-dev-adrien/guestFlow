import { vi } from 'vitest';
/**
 * ReservationsUpcomingPage — DS phase-5 sweep (specs/design-system/ds-sweep-planning.md §7):
 * a load FAILURE must surface the retryable ErrorAlert — the page used to swallow it into
 * « Aucune réservation à venir. » (failure disguised as an empty list).
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/reservationsApi', () => ({
  __esModule: true, reservationsApi: {
    getUpcomingReservations: vi.fn(),
    getReservation: vi.fn(),
    markPayment: vi.fn(),
    getReservationSas: vi.fn(),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ alerts: [] }),
  },
}));

import { reservationsApi } from '../../services/reservationsApi';
import ReservationsUpcomingPage from '../ReservationsUpcomingPage';

// Every plugin active — the Solio configuration these tests describe (specs/plugins/plugins-phase-0-foundation.md).
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));

function renderPage() {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}><DialogProvider>
        <ReservationsUpcomingPage />
      </DialogProvider></ThemeProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  reservationsApi.getUpcomingReservations.mockReset();
  reservationsApi.getReservation.mockReset();
});

test('a failed load shows the ErrorAlert with retry — NOT the empty state', async () => {
  reservationsApi.getUpcomingReservations.mockRejectedValue(new Error('down'));
  renderPage();
  expect(await screen.findByText('Impossible de charger les réservations à venir.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  expect(screen.queryByText('Aucune réservation à venir.')).not.toBeInTheDocument();
});

test('an actually-empty list shows the EmptyState (no error)', async () => {
  reservationsApi.getUpcomingReservations.mockResolvedValue({ today: '2026-10-18', days: [] });
  renderPage();
  expect(await screen.findByText('Aucune réservation à venir.')).toBeInTheDocument();
  expect(screen.queryByText('Impossible de charger les réservations à venir.')).not.toBeInTheDocument();
});
