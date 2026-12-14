// specs/payments/quote-full-or-installments.md rule 20 — the home card « Devis confirmés »: the server's lines as they come, each opening the new reservation; nothing
// when the list is empty or the call fails.
import React from 'react';
import { render as rtlRender, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getDevisConfirmed: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import DevisConfirmedAlert from '../DevisConfirmedAlert';

const ATTENTION = { key: 'devis-confirmed', severity: 'info', count: 2, title: 'Devis confirmés', detail: '2 devis devenus réservations' };
const render = (ui) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
const line = (over = {}) => ({
  devisId: 1, reservationId: 812, devisNumber: '2026-12-004', sentence: 'Devis 2026-12-004 — Camille Martin — confirmé par l’acompte (3 fois)', whenLabel: 'jeudi 10 décembre à 14 h 05', ...over,
});

beforeEach(() => { dashboardApi.getDevisConfirmed.mockReset(); });

test('renders the server lines, each opening its reservation', async () => {
  dashboardApi.getDevisConfirmed.mockResolvedValue({
    alerts: [line(), line({ devisId: 2, reservationId: 813, devisNumber: '2026-12-005', sentence: 'Devis 2026-12-005 — Marie Durand — confirmé par le paiement intégral' })],
  });
  render(<DevisConfirmedAlert attention={ATTENTION} />);
  expect(await screen.findByText('Devis confirmés')).toBeInTheDocument();
  expect(screen.getByText('Devis 2026-12-004 — Camille Martin — confirmé par l’acompte (3 fois)')).toBeInTheDocument();
  expect(screen.getByText('Devis 2026-12-005 — Marie Durand — confirmé par le paiement intégral')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Ouvrir la réservation du devis 2026-12-004' })).toHaveAttribute('href', expect.stringContaining('/reservations/812'));
  expect(screen.getByRole('link', { name: 'Ouvrir la réservation du devis 2026-12-005' })).toHaveAttribute('href', expect.stringContaining('/reservations/813'));
});

test('renders nothing while pending, when empty, and on error', async () => {
  dashboardApi.getDevisConfirmed.mockReturnValue(new Promise(() => {}));
  const pending = render(<DevisConfirmedAlert attention={ATTENTION} />);
  expect(pending.container.firstChild).toBeNull();
  pending.unmount();
  dashboardApi.getDevisConfirmed.mockResolvedValue({ alerts: [] });
  const empty = render(<DevisConfirmedAlert attention={ATTENTION} />);
  await act(() => dashboardApi.getDevisConfirmed.mock.results.at(-1).value);
  expect(empty.container.firstChild).toBeNull();
  empty.unmount();
  dashboardApi.getDevisConfirmed.mockRejectedValue(new Error('boom'));
  const failed = render(<DevisConfirmedAlert attention={ATTENTION} />);
  await act(() => dashboardApi.getDevisConfirmed.mock.results.at(-1).value.catch(() => {}));
  expect(failed.container.firstChild).toBeNull();
});
