// specs/linen/bathrobe-stay-option.md rule 14 — the shortage alert names the bathrobes like any other type (the server words the label).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../../services/dashboardApi', () => ({ dashboardApi: { getLinenShortageAlert: vi.fn() } }));
vi.mock('../../sdk', async (importOriginal) => ({
  ...(await importOriginal()),
  AttentionCard: ({ children }) => <div>{children}</div>,
}));

import { dashboardApi } from '../../../services/dashboardApi';
import LinenShortageAlert from '../LinenShortageAlert';

test('a bathrobe shortage reads « Peignoirs : jusqu’à 2 manquants »', async () => {
  dashboardApi.getLinenShortageAlert.mockResolvedValue({
    shortagesByType: [{
      type: 'bathrobe', label: 'Peignoirs', maxMissing: 2, firstShortageDate: '2026-12-10', lastShortageDate: '2026-12-12', laterShortage: false, impactedReservations: [], // date-literal-ok: nothing compares it with today
    }],
  });
  render(<MemoryRouter><LinenShortageAlert attention={{}} /></MemoryRouter>);
  expect(await screen.findByText('Peignoirs')).toBeInTheDocument();
  expect(screen.getByText(/2 manquants/)).toBeInTheDocument();
});
