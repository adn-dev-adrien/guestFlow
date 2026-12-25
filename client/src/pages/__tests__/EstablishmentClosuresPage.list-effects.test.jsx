// specs/pricing/closures-absences-split.md rules 5, 6, 8, 12, 13 — the closures section: what it stops, its list (period, scope,
// nights and state as the server words them, the past ones folded), the effect lines of the dialog, the reopening refused under its field.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true, calendarApi: { getAbsences: vi.fn(), getEstablishmentClosures: vi.fn(), getClosureConflicts: vi.fn() },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import { CLOSURE, NONE, media, ClosuresSection } from './establishmentClosuresFixtures';

const ALL_HOUSES = {
  ...CLOSURE, id: 8, propertyId: null, propertyName: null, label: 'Fermeture hivernale', status: 'current', nights: 28, periodLabel: 'du lun. 1 févr. au dim. 28 févr. 2027 inclus',
};
const OLD = { ...CLOSURE, id: 9, label: 'Annuelle passée', status: 'past' };
const EFFECTS = ['3 nuits fermées, du lun. 1 févr. au mer. 3 févr. inclus, pour Gîte.', 'Bloquées sur le site, les plateformes et l’iCal dès l’enregistrement.'];

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getEstablishmentClosures.mockResolvedValue([CLOSURE, ALL_HOUSES, OLD]);
  calendarApi.getClosureConflicts.mockResolvedValue({ ...NONE, effects: EFFECTS });
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte' }]);
});
afterEach(() => { window.matchMedia = orig; });

const renderSection = () => render(<MemoryRouter><DialogProvider><ClosuresSection /></DialogProvider></MemoryRouter>);

test('rules 5, 6, 8 — what it stops, then the rows with the server’s period, scope, nights and state; the past ones are folded', async () => {
  renderSection();
  expect(await screen.findByText('Fermeture hivernale')).toBeInTheDocument();
  expect(screen.getByText('Ce qui s’arrête')).toBeInTheDocument();
  expect(screen.getByText('du lun. 1 févr. au dim. 28 févr. 2027 inclus')).toBeInTheDocument();
  expect(screen.getByText('Tous les logements')).toBeInTheDocument();
  expect(screen.getByText('28 nuits')).toBeInTheDocument();
  expect(screen.getByText('En cours')).toBeInTheDocument();
  expect(screen.getByText('À venir', { selector: '.MuiChip-label' })).toBeInTheDocument();
  expect(screen.queryByText('Annuelle passée')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Passées \(1\)/ }));
  expect(await screen.findByText('Annuelle passée')).toBeInTheDocument();
});

test('rule 12 — the dialog shows the effect lines of the server once the dates are valid', async () => {
  renderSection();
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier Travaux' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Effet')).toBeInTheDocument();
  EFFECTS.forEach((line) => expect(within(dialog).getByText(line)).toBeInTheDocument());
});

test('rule 10 — no kind toggle in the dialog: lodging, label, first closed day, reopening', async () => {
  renderSection();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une fermeture' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByRole('button', { name: 'À l\'heure' })).not.toBeInTheDocument();
  expect(within(dialog).getByRole('combobox', { name: 'Logement' })).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Libellé')).toBeInTheDocument();
  expect(within(dialog).getByRole('group', { name: 'Premier jour fermé' })).toBeInTheDocument();
  expect(within(dialog).getByRole('group', { name: 'Réouverture' })).toBeInTheDocument();
  await waitFor(() => expect(calendarApi.getClosureConflicts).not.toHaveBeenCalled());
});
