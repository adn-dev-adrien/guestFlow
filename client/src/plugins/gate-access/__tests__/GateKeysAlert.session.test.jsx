import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

// specs/guest-app/guest-app-bath-session-access.md rule 13 (failure display, 2026-12-09) — a failed key of an outside bath session
// is a line linked to its fiche /passages/<id>, not an orphan.

vi.mock('../../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getGateKeysAlerts: vi.fn() } }));

import { dashboardApi } from '../../../services/dashboardApi';
import GateKeysAlert from '../GateKeysAlert';

const ATTENTION = { key: 'gate-keys', severity: 'urgent', count: 1, title: 'Clés portail', detail: '' };

test('a session key failure links to /passages/<id> when the session lives', async () => {
  dashboardApi.getGateKeysAlerts.mockResolvedValue({
    failures: [{
      reservationId: 'session-7', name: 'Bain nordique · Marie · 07/10 19 h', action: 'create', title: 'Clé portail non créée', reason: 'erreur', exists: true, to: '/passages/7',
    }],
    stale: false,
  });
  render(<MemoryRouter><GateKeysAlert attention={ATTENTION} /></MemoryRouter>);
  const link = await screen.findByRole('link');
  expect(link.getAttribute('href')).toMatch(/^\/passages\/7/);
  expect(screen.getByText(/Bain nordique · Marie · 07\/10 19 h/)).toBeInTheDocument();
});
