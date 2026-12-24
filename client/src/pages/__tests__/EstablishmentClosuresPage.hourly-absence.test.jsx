// specs/pricing/hourly-absences.md §6 — the closures dialog's « À l'heure »: its fields, what is already booked inside
// (a warning, Save stays enabled), the save, and the absences listed with the closures.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true,
  calendarApi: {
    getAbsences: vi.fn(), getAbsenceConflicts: vi.fn(), createAbsence: vi.fn(), updateAbsence: vi.fn(), deleteAbsence: vi.fn(),
    getEstablishmentClosures: vi.fn(), getClosureConflicts: vi.fn(), createEstablishmentClosure: vi.fn(),
  },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import EstablishmentClosuresPage from '../EstablishmentClosuresPage';
import { CLOSURE, inDays, media } from './establishmentClosuresFixtures';

const DAY = inDays(1);
const ABSENCE = {
  id: 3, label: 'Dîner dehors', startAt: `${DAY}T18:00`, endAt: `${DAY}T23:00`, periodLabel: 'ven. 25 déc. 18 h → 23 h', past: false,
};
const SESSION = { key: 's1', label: 'ven. 25 déc. 19 h · Marie Test', detail: 'Bain nordique', url: '/passages/7' };
const ORDER = { key: 'o1', label: 'ven. 25 déc. 20 h · Bo Test', detail: 'Commande n° 4', url: '/commandes-app?order=4' };

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getEstablishmentClosures.mockResolvedValue([CLOSURE]);
  calendarApi.getAbsences.mockResolvedValue([ABSENCE]);
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [], orders: [] });
  calendarApi.createAbsence.mockResolvedValue({ id: 4 });
  calendarApi.updateAbsence.mockResolvedValue({ ok: true });
  calendarApi.deleteAbsence.mockResolvedValue({ ok: true });
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte' }]);
});
afterEach(() => { window.matchMedia = orig; });

const renderPage = () => render(<MemoryRouter><DialogProvider><EstablishmentClosuresPage /></DialogProvider></MemoryRouter>);

async function openExisting() {
  renderPage();
  fireEvent.click(await screen.findByText('Dîner dehors'));
  return screen.findByRole('dialog');
}

const time = (dialog, label, value) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });

test('the absences are listed with the closures, their period as the server words it', async () => {
  renderPage();
  expect(await screen.findByText('ven. 25 déc. 18 h → 23 h')).toBeInTheDocument();
  expect(screen.getByText('Travaux')).toBeInTheDocument();
  expect(screen.getByText('À l\'heure')).toBeInTheDocument();
});

test('the dialog starts on whole days, and « À l’heure » shows label, start, end and the heating sentence', async () => {
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: /Ajouter une fermeture/ }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Journées entières' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(dialog).getByRole('combobox', { name: 'Logement concerné' })).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'À l\'heure' }));
  expect(within(dialog).queryByRole('combobox', { name: 'Logement concerné' })).not.toBeInTheDocument();
  expect(within(dialog).getByLabelText('Libellé')).toHaveValue('Absence');
  expect(within(dialog).getByLabelText('Heure de début')).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Heure de fin')).toBeInTheDocument();
  expect(within(dialog).getByText(/à allumer pendant l'absence sont bloquées aussi/)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
});

test('a saved absence opens on its hours, without the choice of kind, and saves its moments', async () => {
  const dialog = await openExisting();
  expect(within(dialog).getByText('Modifier l’absence')).toBeInTheDocument();
  expect(within(dialog).queryByRole('button', { name: 'Journées entières' })).not.toBeInTheDocument();
  time(dialog, 'Heure de début', '17:30');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(calendarApi.updateAbsence).toHaveBeenCalledWith(3, { label: 'Dîner dehors', startAt: `${DAY}T17:30`, endAt: `${DAY}T23:00` }));
  expect(calendarApi.createEstablishmentClosure).not.toHaveBeenCalled();
});

test('what is already booked is listed with « Ouvrir », and Save stays enabled (rule 16)', async () => {
  calendarApi.getAbsenceConflicts.mockResolvedValue({ sessions: [SESSION], orders: [ORDER] });
  const dialog = await openExisting();
  expect(await within(dialog).findByText('Déjà réservé pendant cette absence')).toBeInTheDocument();
  expect(calendarApi.getAbsenceConflicts).toHaveBeenCalledWith({ startAt: ABSENCE.startAt, endAt: ABSENCE.endAt });
  expect(within(dialog).getByRole('link', { name: `Ouvrir : ${SESSION.label}` })).toHaveAttribute('href', '/passages/7');
  expect(within(dialog).getByRole('link', { name: `Ouvrir : ${ORDER.label}` })).toHaveAttribute('href', ORDER.url);
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
});

test('an end before the start cannot be saved', async () => {
  const dialog = await openExisting();
  time(dialog, 'Heure de fin', '17:00');
  expect(within(dialog).getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
});

test('a refusal of the server stays in the dialog', async () => {
  calendarApi.updateAbsence.mockRejectedValue(Object.assign(new Error('x'), { error: 'Cette période chevauche déjà une absence.' }));
  const dialog = await openExisting();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
  expect(await within(dialog).findByText('Cette période chevauche déjà une absence.')).toBeInTheDocument();
});

test('an absence is deleted after confirmation', async () => {
  renderPage();
  const row = (await screen.findByText('Dîner dehors')).closest('tr');
  await userEvent.click(within(row).getByRole('button', { name: 'Supprimer' }));
  const confirm = await screen.findByRole('dialog');
  expect(within(confirm).getByText('Supprimer cette absence ?')).toBeInTheDocument();
  await userEvent.click(within(confirm).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(calendarApi.deleteAbsence).toHaveBeenCalledWith(3));
});
