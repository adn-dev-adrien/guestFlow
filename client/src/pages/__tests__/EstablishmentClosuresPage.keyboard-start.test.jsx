// specs/pricing/establishment-closures.md rule 21 (2026-11-02, amended 2026-12-25 by specs/pricing/closures-absences-split.md rule 14) — the dates are the house native
// `DateField`: a start entered pre-fills the reopening to start + 1 and keeps the focus where it is; a start typed past
// today + 5 years says so under its field and is not previewed (date horizon, 2026-11-02).
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true, calendarApi: {
    getAbsences: vi.fn(), getEstablishmentClosures: vi.fn(),
    getClosureConflicts: vi.fn(),
    updateEstablishmentClosure: vi.fn(),
    createEstablishmentClosure: vi.fn(),
  },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { NONE, media, ClosuresSection } from './establishmentClosuresFixtures';
import { horizonEnd } from '../../utils/dateHorizon';
import { addIsoDays } from '../../utils/isoDay';

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getEstablishmentClosures.mockResolvedValue([]);
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte' }]);
  calendarApi.getClosureConflicts.mockResolvedValue(NONE);
});
afterEach(() => { window.matchMedia = orig; });

async function openNewClosure() {
  render(<MemoryRouter><DialogProvider><ClosuresSection /></DialogProvider></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: /Ajouter/ }));
  return screen.findByRole('dialog');
}

test('rule 21: a start date entered pre-fills the reopening to start + 1 and moves no focus', async () => {
  const dialog = await openNewClosure();
  const start = within(dialog).getByLabelText('Premier jour fermé');
  start.focus();
  fireEvent.change(start, { target: { value: '2030-03-10' } }); // date-literal-ok: far ahead, only compared with itself
  expect(within(dialog).getByLabelText('Réouverture')).toHaveValue('2030-03-11'); // date-literal-ok: far ahead
  expect(document.activeElement).toBe(start);
});

test('rule 21: a reopening already after the new start is left as typed', async () => {
  const dialog = await openNewClosure();
  fireEvent.change(within(dialog).getByLabelText('Premier jour fermé'), { target: { value: '2030-03-10' } }); // date-literal-ok: far ahead
  fireEvent.change(within(dialog).getByLabelText('Réouverture'), { target: { value: '2030-03-20' } }); // date-literal-ok: far ahead
  fireEvent.change(within(dialog).getByLabelText('Premier jour fermé'), { target: { value: '2030-03-12' } }); // date-literal-ok: far ahead
  expect(within(dialog).getByLabelText('Réouverture')).toHaveValue('2030-03-20'); // date-literal-ok: far ahead
});

test('rule 21: a start typed six years ahead says it is too far, is not previewed and cannot be saved', async () => {
  const dialog = await openNewClosure();
  const tooFar = addIsoDays(horizonEnd(), 366);
  fireEvent.change(within(dialog).getByLabelText('Premier jour fermé'), { target: { value: tooFar } });
  expect(within(dialog).getByText('Date trop lointaine : 5 ans au plus.')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  expect(calendarApi.getClosureConflicts.mock.calls.map(([q]) => q.startDate)).not.toContain(tooFar);
});
