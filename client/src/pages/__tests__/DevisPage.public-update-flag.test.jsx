/**
 * DevisPage — « Message du client après envoi » (specs/site/public-request-abuse-and-grouping.md
 * rules 14, 21): a website quote the guest wrote about again after the operator sent it says so in
 * the list.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));
vi.mock('react-router', async () => ({
  __esModule: true,
  ...(await vi.importActual('react-router')),
  useNavigate: () => mockNavigate,
}));

vi.mock('../../services/devisApi', () => ({ __esModule: true, devisApi: { getDevis: vi.fn(), deleteDevis: vi.fn(), convertDevisToReservation: vi.fn(), getDevisPdfBlob: vi.fn() } }));

vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({
    confirm: vi.fn().mockResolvedValue(false),
    alert: vi.fn().mockResolvedValue(undefined),
  }),
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));

import { devisApi } from '../../services/devisApi';
import DevisPage from '../DevisPage';

// Every plugin active — the Solio configuration these tests describe (specs/plugins/plugins-phase-0-foundation.md).
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const DEVIS = {
  id: 1,
  devisNumber: 'D-2026-001',
  devisStatus: 'draft',
  clientName: 'Ada Lovelace',
  lastName: 'Lovelace',
  firstName: 'Ada',
  propertyName: 'La Granja',
  startDate: '2026-07-10',
  endDate: '2026-07-13',
  finalPrice: 600,
  requestOrigin: 'public',
};

function renderPage() {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>
        <DevisPage />
      </ThemeProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  devisApi.getDevis.mockReset();
});

test('a sent quote the guest wrote about again is flagged', async () => {
  devisApi.getDevis.mockResolvedValue([{ ...DEVIS, devisStatus: 'sent', status: 'sent', publicUpdatedAfterSendAt: '2026-10-27 10:00:00' }]);
  renderPage();
  expect((await screen.findAllByText('Message du client après envoi')).length).toBeGreaterThan(0);
});

test('without the stamp, no flag', async () => {
  devisApi.getDevis.mockResolvedValue([{ ...DEVIS, publicUpdatedAfterSendAt: null }]);
  renderPage();
  await screen.findAllByText('D-2026-001');
  expect(screen.queryByText('Message du client après envoi')).not.toBeInTheDocument();
});
