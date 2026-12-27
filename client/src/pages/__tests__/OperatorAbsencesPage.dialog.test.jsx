// specs/pricing/closures-absences-split.md rules 5-13 and specs/pricing/hourly-absences.md §6 — the absences section: its
// list with the state the server gave, its dialog without a kind toggle (departure / return), the effect lines, what is already
// booked inside (a warning, Save stays enabled), the save and the delete.
import React, { useRef } from 'react';
import { vi } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true,
  calendarApi: {
    getAbsences: vi.fn(), getAbsenceConflicts: vi.fn(), createAbsence: vi.fn(), updateAbsence: vi.fn(), deleteAbsence: vi.fn(),
  },
}));

import { calendarApi } from '../../services/calendarApi';
import { FULL_WORDING } from './closuresWordingFixtures';
import OperatorAbsencesPage from '../OperatorAbsencesPage';
import { inDays, media } from './establishmentClosuresFixtures';

const DAY = inDays(1);
const ABSENCE = {
  id: 3, label: 'Dîner dehors', startAt: `${DAY}T18:00`, endAt: `${DAY}T23:00`, periodLabel: 'ven. 25 déc. 18 h → 23 h', status: 'upcoming', durationLabel: '5 h',
};
const PAST = {
  id: 4, label: 'Noël chez Léa', startAt: '2020-12-24T10:00', endAt: '2020-12-25T10:00', periodLabel: 'jeu. 24 déc. 2020 10 h → ven. 25 déc. 10 h', status: 'past', durationLabel: '1 jour',
};
const SESSION = { key: 's1', label: 'ven. 25 déc. 19 h · Marie Test', detail: 'Bain nordique', url: '/passages/7' };
const ORDER = { key: 'o1', label: 'ven. 25 déc. 20 h · Bo Test', detail: 'Commande n° 4', url: '/commandes-app?order=4' };
const EFFECTS = ['Bain : aucune séance qui commence entre ven. 25 déc. 18 h et sam. 26 déc. 4 h (chauffe de 5 h comprise).', 'Nuits : toujours réservables.'];

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getAbsences.mockResolvedValue([ABSENCE, PAST]);
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [], orders: [], effects: EFFECTS });
  calendarApi.createAbsence.mockResolvedValue({ id: 5 });
  calendarApi.updateAbsence.mockResolvedValue({ ok: true });
  calendarApi.deleteAbsence.mockResolvedValue({ ok: true });
});
afterEach(() => { window.matchMedia = orig; });

function Harness({ onChanged = () => {} }) {
  const addRef = useRef(null);
  return (
    <>
      <button type="button" onClick={() => addRef.current()}>Ajouter une absence</button>
      <OperatorAbsencesPage addRef={addRef} onChanged={onChanged} wording={FULL_WORDING.absences} />
    </>
  );
}
const renderPage = (props) => render(<MemoryRouter><DialogProvider><Harness {...props} /></DialogProvider></MemoryRouter>);

async function openExisting() {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier Dîner dehors' }));
  return screen.findByRole('dialog');
}

const time = (dialog, label, value) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });

test('rules 5-6, 8 — the section says what it stops, lists the absence with its state and duration, and folds the past ones', async () => {
  renderPage();
  expect(await screen.findByText('ven. 25 déc. 18 h → 23 h')).toBeInTheDocument();
  expect(screen.getByText('Ce qui s’arrête')).toBeInTheDocument();
  expect(screen.getByText('Ce qui continue')).toBeInTheDocument();
  expect(screen.getByText('À venir', { selector: '.MuiChip-label' })).toBeInTheDocument();
  expect(screen.getByText('5 h')).toBeInTheDocument();
  expect(screen.queryByText('Noël chez Léa')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Passées \(1\)/ }));
  expect(await screen.findByText('Noël chez Léa')).toBeInTheDocument();
});

test('rule 10 — the dialog has no kind toggle: label, departure, return', async () => {
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une absence' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByRole('button', { name: 'Journées entières' })).not.toBeInTheDocument();
  expect(within(dialog).queryByRole('combobox', { name: 'Logement' })).not.toBeInTheDocument();
  expect(within(dialog).getByLabelText('Libellé')).toHaveValue('Absence');
  expect(within(dialog).getByLabelText('Heure de départ')).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Heure de retour')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
});

test('rule 11 — a saved absence opens on its moments and saves them', async () => {
  const dialog = await openExisting();
  expect(within(dialog).getByText('Modifier l’absence')).toBeInTheDocument();
  time(dialog, 'Heure de départ', '17:30');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(calendarApi.updateAbsence).toHaveBeenCalledWith(3, { label: 'Dîner dehors', startAt: `${DAY}T17:30`, endAt: `${DAY}T23:00` }));
});

test('rule 12 — the effect lines of the server are shown once the dates are valid', async () => {
  const dialog = await openExisting();
  expect(await within(dialog).findByText('Effet')).toBeInTheDocument();
  EFFECTS.forEach((line) => expect(within(dialog).getByText(line)).toBeInTheDocument());
});

test('rule 13 — what is already booked is listed with « Ouvrir », and Save stays enabled', async () => {
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [SESSION], orders: [ORDER], effects: EFFECTS });
  const dialog = await openExisting();
  expect(await within(dialog).findByText('Déjà réservé pendant cette absence')).toBeInTheDocument();
  expect(calendarApi.getAbsenceConflicts).toHaveBeenCalledWith({ startAt: ABSENCE.startAt, endAt: ABSENCE.endAt, excludeId: ABSENCE.id });
  expect(within(dialog).getByRole('link', { name: `Ouvrir : ${SESSION.label}` })).toHaveAttribute('href', '/passages/7');
  expect(within(dialog).getByRole('link', { name: `Ouvrir : ${ORDER.label}` })).toHaveAttribute('href', ORDER.url);
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
});

test('rule 13 — a return before the departure is refused under its field and Save is disabled', async () => {
  const dialog = await openExisting();
  time(dialog, 'Heure de retour', '17:00');
  expect(within(dialog).getByText('Le retour suit le départ.')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  expect(within(dialog).queryByText('Effet')).not.toBeInTheDocument();
});

test('a refusal of the server stays in the dialog', async () => {
  calendarApi.updateAbsence.mockRejectedValue(Object.assign(new Error('x'), { error: 'Cette période chevauche déjà une absence.' }));
  const dialog = await openExisting();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
  expect(await within(dialog).findByText('Cette période chevauche déjà une absence.')).toBeInTheDocument();
});

test('an absence is deleted after confirmation and the page is told', async () => {
  const onChanged = vi.fn();
  renderPage({ onChanged });
  await userEvent.click(await screen.findByRole('button', { name: 'Supprimer Dîner dehors' }));
  const confirm = await screen.findByRole('dialog');
  expect(within(confirm).getByText('Supprimer cette absence ?')).toBeInTheDocument();
  await userEvent.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(calendarApi.deleteAbsence).toHaveBeenCalledWith(3));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
});

test('rule 9 — with no absence the section shows its empty state and its add action', async () => {
  calendarApi.getAbsences.mockResolvedValue([]);
  renderPage();
  expect(await screen.findByText('Aucune absence')).toBeInTheDocument();
  await userEvent.click(screen.getAllByRole('button', { name: 'Ajouter une absence' }).at(-1));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
});
