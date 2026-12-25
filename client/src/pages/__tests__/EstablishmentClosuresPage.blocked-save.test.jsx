// specs/pricing/closures-absences-split.md rule 15 (rule 13 made true, 2026-12-25) — a reservation or an open payment request on the
// dates refuses the closure « at once »: Save is disabled and the « Effet » block (« dès l'enregistrement ») is not shown.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true, calendarApi: {
    getAbsences: vi.fn(), getEstablishmentClosures: vi.fn(), getClosureConflicts: vi.fn(),
    updateEstablishmentClosure: vi.fn(), createEstablishmentClosure: vi.fn(),
  },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { CLOSURE, NONE, media, ClosuresSection } from './establishmentClosuresFixtures';

const RESA = { id: 7, label: '22341 · Cy Test · 02/11 → 05/11', detail: 'Gîte', url: '/reservations/7' };
const EFFECT = 'Bloquées sur le site, les plateformes et l’iCal dès l’enregistrement.';

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getEstablishmentClosures.mockResolvedValue([CLOSURE]);
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte' }]);
});
afterEach(() => { window.matchMedia = orig; });

async function openClosure() {
  render(<MemoryRouter><DialogProvider><ClosuresSection /></DialogProvider></MemoryRouter>);
  fireEvent.click(await screen.findByText('Travaux'));
  return screen.findByRole('dialog');
}

test('rule 13 — a reservation on the dates: Save disabled, no effect line', async () => {
  calendarApi.getClosureConflicts.mockResolvedValue({ ...NONE, reservations: [RESA], effects: [EFFECT] });
  const dialog = await openClosure();
  await within(dialog).findByRole('alert');
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  expect(within(dialog).queryByText(EFFECT)).toBeNull();
});

test('rule 13 — no conflict: Save enabled and the effect shown', async () => {
  calendarApi.getClosureConflicts.mockResolvedValue({ ...NONE, effects: [EFFECT] });
  const dialog = await openClosure();
  expect(await within(dialog).findByText(EFFECT)).toBeInTheDocument();
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
});
