/**
 * DevisPage — the creation date and time of each devis, and the « Origine » filter pre-selected from
 * `?origin=` (specs/devis/devis-created-date-and-home-rows.md rules 1-4 and 8).
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

vi.mock('../../api', () => ({
  __esModule: true,
  default: {
    getDevis: vi.fn(),
    deleteDevis: vi.fn(),
    convertDevisToReservation: vi.fn(),
    getDevisPdfBlob: vi.fn(),
  },
}));

vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => ({ confirm: vi.fn().mockResolvedValue(false), alert: vi.fn().mockResolvedValue(undefined) }),
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));

vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));

import api from '../../api';
import DevisPage from '../DevisPage';

const DEVIS = {
  id: 1, devisNumber: 'D-2026-001', status: 'draft', firstName: 'Ada', lastName: 'Lovelace', propertyName: 'La Granja',
  // date-literal-ok: stored values the page only displays, compared with nothing
  startDate: '2026-07-10', endDate: '2026-07-13', totalTtc: 600, createdAtParis: '2026-11-28T10:04',
};

const renderPage = (url = '/devis') => render(
  <MemoryRouter initialEntries={[url]}>
    <ThemeProvider theme={theme}>
      <DevisPage />
    </ThemeProvider>
  </MemoryRouter>,
);

const matchMedia = window.matchMedia;
const asCards = () => {
  window.matchMedia = (query) => ({
    matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  });
};

beforeEach(() => {
  api.getDevis.mockReset();
});

afterEach(() => {
  window.matchMedia = matchMedia;
});

test('rule 1 — the « Créé le » column follows « N° Devis » and reads the Paris date and time', async () => {
  api.getDevis.mockResolvedValue([DEVIS]);
  renderPage();
  await screen.findByText('D-2026-001');
  const heads = screen.getAllByRole('columnheader').map((h) => h.textContent);
  expect(heads.slice(0, 3)).toEqual(['N° Devis', 'Créé le', 'Statut']);
  const row = screen.getAllByRole('row').find((r) => within(r).queryByText('D-2026-001'));
  expect(within(row).getByText('28/11/2026 10:04')).toBeInTheDocument();
});

test('rule 2 — a card carries « Créé le 28/11/2026 10:04 » on its own caption line', async () => {
  asCards();
  api.getDevis.mockResolvedValue([DEVIS]);
  renderPage();
  expect(await screen.findByText('Créé le 28/11/2026 10:04')).toBeInTheDocument();
});

test('rule 4 — a devis with no creation time shows a dash, in the column and on the card', async () => {
  api.getDevis.mockResolvedValue([{ ...DEVIS, createdAtParis: null }]);
  const table = renderPage();
  await screen.findByText('D-2026-001');
  const row = screen.getAllByRole('row').find((r) => within(r).queryByText('D-2026-001'));
  expect(within(row).getByText('—')).toBeInTheDocument();
  table.unmount();
  asCards();
  renderPage();
  expect(await screen.findByText('Créé le —')).toBeInTheDocument();
});

test('rule 8 — ?origin=public pre-selects « Demandes du site internet » and asks the server for it', async () => {
  api.getDevis.mockResolvedValue([]);
  renderPage('/devis?origin=public');
  expect(await screen.findByText('Demandes du site internet')).toBeInTheDocument();
  expect(api.getDevis).toHaveBeenCalledWith({ requestOrigin: 'public' });
});

test('rule 8 — an unknown ?origin= value is ignored: every devis, no filter sent', async () => {
  api.getDevis.mockResolvedValue([]);
  renderPage('/devis?origin=nonsense');
  await screen.findByText('Aucun devis trouvé.');
  expect(api.getDevis).toHaveBeenCalledWith({});
  expect(screen.queryByText('Demandes du site internet')).not.toBeInTheDocument();
});
