// specs/pricing/closures-absences-split.md rules 14, 15 (rule 13 made true, 2026-12-25) — the refusal the server would give (period over,
// overlap) is said under « Retour » while typing, Save is disabled and no effect line is announced; the days are the
// house native `DateField` (closures-absences-split rule 14).
import React, { useRef } from 'react';
import { vi } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true,
  calendarApi: {
    getAbsences: vi.fn(), getAbsenceConflicts: vi.fn(), createAbsence: vi.fn(), updateAbsence: vi.fn(), deleteAbsence: vi.fn(),
  },
}));

import { calendarApi } from '../../services/calendarApi';
import OperatorAbsencesPage from '../OperatorAbsencesPage';
import { inDays, media } from './establishmentClosuresFixtures';

const DAY = inDays(1);
const ABSENCE = { id: 3, label: 'Dîner dehors', startAt: `${DAY}T18:00`, endAt: `${DAY}T23:00`, periodLabel: 'x', status: 'upcoming', durationLabel: 'durée 5 h' };
const EFFECT = 'Nuits : toujours réservables.';
const OVERLAP = 'Cette période chevauche déjà une absence.';

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getAbsences.mockResolvedValue([ABSENCE]);
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [], orders: [], effects: [EFFECT], refusal: '' });
});
afterEach(() => { window.matchMedia = orig; });

function Harness() {
  const addRef = useRef(null);
  return <OperatorAbsencesPage addRef={addRef} onChanged={() => {}} />;
}

async function openExisting() {
  render(<MemoryRouter><DialogProvider><Harness /></DialogProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier Dîner dehors' }));
  return screen.findByRole('dialog');
}

test('rule 13 — the refusal of the read is printed under « Retour », Save disabled, no effect line', async () => {
  const dialog = await openExisting();
  expect(await within(dialog).findByText(EFFECT)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [], orders: [], effects: [EFFECT], refusal: OVERLAP });
  fireEvent.change(within(dialog).getByLabelText('Heure de retour'), { target: { value: '22:00' } });
  expect(await within(dialog).findByText(OVERLAP)).toBeInTheDocument();
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled());
  expect(within(dialog).queryByText(EFFECT)).toBeNull();
});

test('rule 13 — the refusal goes once the range is free again', async () => {
  const dialog = await openExisting();
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [], orders: [], effects: [EFFECT], refusal: OVERLAP });
  fireEvent.change(within(dialog).getByLabelText('Heure de retour'), { target: { value: '22:00' } });
  await within(dialog).findByText(OVERLAP);
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [], orders: [], effects: [EFFECT], refusal: '' });
  fireEvent.change(within(dialog).getByLabelText('Heure de retour'), { target: { value: '23:00' } });
  await waitFor(() => expect(within(dialog).queryByText(OVERLAP)).toBeNull());
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
});

test('rule 14 — the days are native date inputs; a return day before the departure day cannot be picked', async () => {
  const dialog = await openExisting();
  const back = within(dialog).getByLabelText('Retour');
  expect(back).toHaveAttribute('type', 'date');
  expect(back).toHaveAttribute('min', DAY);
});
