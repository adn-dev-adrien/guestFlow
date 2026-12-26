// specs/planning/planning-two-views.md rule 18 (2026-12-26, planning-8) — `?ouvrir=<id>` opens that closure's dialog once the list is read, then leaves the address.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true, calendarApi: { getAbsences: vi.fn(), getEstablishmentClosures: vi.fn(), getClosureConflicts: vi.fn() },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { CLOSURE, NONE, media, ClosuresSection } from './establishmentClosuresFixtures';

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getEstablishmentClosures.mockResolvedValue([CLOSURE]);
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte' }]);
  calendarApi.getClosureConflicts.mockResolvedValue(NONE);
});
afterEach(() => { window.matchMedia = orig; });

const renderAt = (url) => render(<MemoryRouter initialEntries={[url]}><DialogProvider><ClosuresSection /></DialogProvider></MemoryRouter>);

test('a known id opens the closure dialog filled with it', async () => {
  renderAt('/parametres/vacances-fermetures/fermetures?ouvrir=5');
  const dialog = await screen.findByRole('dialog');
  expect(await screen.findByDisplayValue('Travaux')).toBeInTheDocument();
  expect(dialog).toBeInTheDocument();
});

test('an unknown id opens nothing', async () => {
  renderAt('/parametres/vacances-fermetures/fermetures?ouvrir=999');
  await screen.findAllByText(/Travaux/);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
