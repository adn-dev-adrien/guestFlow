// specs/pricing/closures-absences-split.md rule 19 — the lines come from the server: with every plugin on the screen reads as before,
// word for word and in the same order; with none there is no plugin word and no « Absences » entry.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/calendarApi', () => ({
  __esModule: true,
  calendarApi: { getEstablishmentClosures: vi.fn(), getAbsences: vi.fn(), getClosuresWording: vi.fn(), getClosureConflicts: vi.fn(), getAbsenceConflicts: vi.fn() },
}));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import SeasonsClosuresPage from '../SeasonsClosuresPage';
import { media } from './establishmentClosuresFixtures';
import { FULL_WORDING, BARE_WORDING } from './closuresWordingFixtures';

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <DialogProvider>
      <Routes><Route path="/parametres/vacances-fermetures/:section?" element={<SeasonsClosuresPage />} /></Routes>
    </DialogProvider>
  </MemoryRouter>,
);
const linesOf = (title) => within(screen.getByRole('heading', { name: title }).parentElement).getAllByRole('listitem').map((li) => li.textContent);

let orig;
beforeEach(() => {
  vi.clearAllMocks();
  orig = window.matchMedia;
  window.matchMedia = media(false);
  calendarApi.getEstablishmentClosures.mockResolvedValue([]);
  calendarApi.getAbsences.mockResolvedValue([]);
  catalogueApi.getProperties.mockResolvedValue([]);
});
afterEach(() => { window.matchMedia = orig; });

test('every plugin on — the closures and absences sections read exactly as before', async () => {
  calendarApi.getClosuresWording.mockResolvedValue(FULL_WORDING);
  renderAt('/parametres/vacances-fermetures');
  await screen.findByText('Aucune fermeture');
  expect(linesOf('Ce qui s’arrête')).toEqual(['Réservation des nuits : site, plateformes et iCal', 'Séances, quand tous les logements sont fermés', 'Nuits retirées du taux d’occupation']);
  expect(linesOf('Ce qui continue')).toEqual(['Vente des bons cadeaux', 'Refusée s’il existe déjà une réservation sur ces dates']);
});

test('every plugin on — the absences section and its empty state', async () => {
  calendarApi.getClosuresWording.mockResolvedValue(FULL_WORDING);
  renderAt('/parametres/vacances-fermetures/absences');
  await screen.findByText('Aucune absence');
  expect(screen.getByText('Indiquez quand personne n’est sur place pour préparer une séance ou livrer.')).toBeInTheDocument();
  expect(linesOf('Ce qui s’arrête')).toEqual(['Séances pendant l’absence, et celles à allumer pendant', 'Livraisons de la boutique : reprises au retour']);
  expect(linesOf('Ce qui continue')).toEqual(['Réservation des nuits, partout', 'Commandes de la boutique, livrées au retour', 'Vente des bons cadeaux', 'Ce qui est déjà réservé est honoré']);
});

test('no plugin — no plugin word, no « Absences » entry, and its URL returns to the page root', async () => {
  calendarApi.getClosuresWording.mockResolvedValue(BARE_WORDING);
  renderAt('/parametres/vacances-fermetures/absences');
  await screen.findByText('Aucune fermeture');
  const nav = within(screen.getByRole('navigation', { name: 'Rubriques' }));
  expect(nav.getAllByRole('button')).toHaveLength(1);
  expect(nav.queryByText('Absences')).toBeNull();
  expect(linesOf('Ce qui s’arrête')).toEqual(['Réservation des nuits : site, plateformes et iCal', 'Nuits retirées du taux d’occupation']);
  expect(linesOf('Ce qui continue')).toEqual(['Refusée s’il existe déjà une réservation sur ces dates']);
  await waitFor(() => expect(document.body.textContent).not.toMatch(/séance|boutique|bons cadeaux/i));
});
