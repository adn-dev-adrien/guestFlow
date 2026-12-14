import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

// Regression guard against the legacy PageHeader → PageActionBar migration: the page used to pass
// an `actions={<Button>}` prop that the old PageHeader silently dropped, so the "Nouveau devis"
// button never rendered. The test below pins both the visibility AND the click → /reservations/new
// navigation behaviour.

// vi.mock is hoisted to the top of the file BEFORE imports + const declarations, so
// `mockNavigate` needs to be inside vi.hoisted() to be visible at mock-eval time. And
// `vi.importActual` is the async equivalent of Jest's `jest.requireActual`.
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
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn(),
  }),
}));

import { devisApi } from '../../services/devisApi';
import DevisPage from '../DevisPage';

// Every plugin active — the Solio configuration these tests describe (specs/plugins/plugins-phase-0-foundation.md).
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));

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
  mockNavigate.mockReset();
  devisApi.getDevis.mockReset();
  devisApi.getDevis.mockResolvedValue([]);
});

describe('DevisPage — "Nouveau devis" button', () => {
  test('the create button is visible in the page action bar', async () => {
    renderPage();
    // The button label is rendered (not collapsed to an icon-only IconButton).
    expect(await screen.findByRole('button', { name: /Nouveau devis/i })).toBeInTheDocument();
  });

  test('clicking the create button navigates to /reservations/new?mode=devis', async () => {
    const user = userEvent.setup();
    renderPage();
    const button = await screen.findByRole('button', { name: /Nouveau devis/i });

    await user.click(button);

    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/reservations/new?mode=devis');
  });

  test('the create button is reachable even while the devis list is loading', async () => {
    // Hold the API in a pending state.
    let resolveList;
    devisApi.getDevis.mockReturnValueOnce(new Promise((resolve) => { resolveList = resolve; }));

    renderPage();
    // Button visible immediately — not gated by the list fetch.
    expect(screen.getByRole('button', { name: /Nouveau devis/i })).toBeInTheDocument();

    // Resolve the API to let the page settle without dangling promises in the test.
    resolveList([]);
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
  });
});
