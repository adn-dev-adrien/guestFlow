// specs/pricing/closures-absences-split.md rules 1-4 — « Fermetures & absences »: the sub-menu with its counts, the order of the
// sections, each section on its own URL, the phone's list of sections then a section with its back arrow, the add action.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true,
  calendarApi: { getEstablishmentClosures: vi.fn(), getAbsences: vi.fn(), getClosuresWording: vi.fn(), getClosureConflicts: vi.fn(), getAbsenceConflicts: vi.fn() },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));
const slot = vi.hoisted(() => ({ sections: [] }));
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => slot.sections }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import SeasonsClosuresPage from '../SeasonsClosuresPage';
import { CLOSURE, media } from './establishmentClosuresFixtures';
import { FULL_WORDING } from './closuresWordingFixtures';

const PAST_CLOSURE = { ...CLOSURE, id: 6, label: 'Hiver passé', status: 'past' };
const ABSENCE = { id: 1, label: 'Noël', startAt: '2030-12-25T11:00', endAt: '2030-12-25T22:00', periodLabel: 'x', status: 'upcoming', durationLabel: '11 h' }; // date-literal-ok: far ahead, never compared with today
const SCHOOL = {
  key: 'vacances-scolaires', label: 'Vacances scolaires', description: 'Zones A, B, C', Icon: () => null, tone: 'warning', addLabel: 'Ajouter une période', pluginId: 'school-holidays',
  Component: () => <p>Section scolaire</p>, fetchCount: async () => 4,
};

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <DialogProvider>
      <Routes><Route path="/parametres/vacances-fermetures/:section?" element={<SeasonsClosuresPage />} /></Routes>
      <Where />
    </DialogProvider>
  </MemoryRouter>,
);

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  slot.sections = [];
  calendarApi.getEstablishmentClosures.mockResolvedValue([CLOSURE, PAST_CLOSURE]);
  calendarApi.getAbsences.mockResolvedValue([ABSENCE]);
  calendarApi.getClosuresWording.mockResolvedValue(FULL_WORDING);
  calendarApi.getClosureConflicts.mockResolvedValue({ reservations: [], requests: [], devis: [], effects: [] });
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte' }]);
});
afterEach(() => { window.matchMedia = orig; });

const rows = () => within(screen.getByRole('navigation', { name: 'Rubriques' })).getAllByRole('button');

test('rules 1-2 — one row per section in order, with its description and the count of current and upcoming entries', async () => {
  renderAt('/parametres/vacances-fermetures');
  await waitFor(() => expect(rows()[0]).toHaveTextContent('1'));
  expect(rows().map((r) => r.querySelector('p, .MuiTypography-body2').textContent)).toEqual(['Fermetures', 'Absences']);
  expect(rows()[0]).toHaveTextContent('Logements fermés à la réservation');
  expect(rows()[1]).toHaveTextContent('Personne sur place, logements ouverts');
  expect(rows()[0]).toHaveAttribute('aria-current', 'page');
});

test('rule 2 — a plugin section comes after the two core ones, its count from the plugin', async () => {
  slot.sections = [SCHOOL];
  renderAt('/parametres/vacances-fermetures/absences');
  await waitFor(() => expect(rows()[2]).toHaveTextContent('4'));
  expect(rows().map((r) => r.querySelector('.MuiTypography-body2').textContent)).toEqual(['Fermetures', 'Absences', 'Vacances scolaires']);
  expect(rows()[1]).toHaveAttribute('aria-current', 'page');
});

test('rule 4 — each section has its URL; a click on a row navigates, an unknown section falls back to the page', async () => {
  slot.sections = [SCHOOL];
  renderAt('/parametres/vacances-fermetures/fermetures');
  expect(await screen.findByText('Travaux')).toBeInTheDocument();
  await userEvent.click(rows()[2]);
  expect(screen.getByTestId('where')).toHaveTextContent('/parametres/vacances-fermetures/vacances-scolaires');
  expect(await screen.findByText('Section scolaire')).toBeInTheDocument();
});

test('rule 4 — a section that does not exist (plugin off) goes back to the page', async () => {
  renderAt('/parametres/vacances-fermetures/vacances-scolaires');
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/parametres\/vacances-fermetures$/));
});

test('rule 7 — the page bar carries the open section’s own add action', async () => {
  renderAt('/parametres/vacances-fermetures/absences');
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une absence' }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
});

test('rule 3 — on a phone the page opens on the list of sections, a section opens full width with a way back', async () => {
  window.matchMedia = media(true);
  renderAt('/parametres/vacances-fermetures');
  await screen.findByRole('navigation', { name: 'Rubriques' });
  expect(rows()).toHaveLength(2);
  expect(screen.queryByText('Ce qui s’arrête')).not.toBeInTheDocument();
  await userEvent.click(rows()[1]);
  expect(await screen.findByText('Ce qui s’arrête')).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Rubriques' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ajouter une absence' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Retour/ }));
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/parametres\/vacances-fermetures$/);
  expect(rows()).toHaveLength(2);
});
