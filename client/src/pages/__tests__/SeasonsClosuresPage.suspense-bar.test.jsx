// specs/design-system/ds-tabs.md rule 12, as « Fermetures & absences » keeps it (specs/pricing/closures-absences-split.md): while a plugin
// section loads, the page bar and the sub-menu stay on screen, with a loading state in the section's place and no Save / Cancel.
import React, { lazy } from 'react';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

let release;
const Lazy = lazy(() => new Promise((resolve) => {
  release = () => resolve({ default: () => <div data-testid="loaded">chargée</div> });
}));

vi.mock('../../plugins/sdk/useSlot', () => ({
  useSlot: () => [{
    key: 'school', pluginId: 'school-holidays', label: 'Vacances scolaires', description: 'Zones', Icon: () => null, tone: 'warning', addLabel: 'Ajouter une période', Component: Lazy, fetchCount: async () => 0,
  }],
}));
vi.mock('../EstablishmentClosuresPage', () => ({ default: () => <div>closures</div> }));
vi.mock('../OperatorAbsencesPage', () => ({ default: () => <div>absences</div> }));
vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getEstablishmentClosures: vi.fn().mockResolvedValue([]), getAbsences: vi.fn().mockResolvedValue([]), getClosuresWording: vi.fn().mockResolvedValue({ closures: { stops: [], goes: [] }, absences: { stops: [], goes: [], emptyMessage: '' } }) } }));

import SeasonsClosuresPage from '../SeasonsClosuresPage';

test('while the plugin section loads, the sub-menu and the page bar are on screen, and no Save / Cancel the page does not have', async () => {
  render(
    <MemoryRouter initialEntries={['/parametres/vacances-fermetures/school']}>
      <Routes><Route path="/parametres/vacances-fermetures/:section?" element={<SeasonsClosuresPage />} /></Routes>
    </MemoryRouter>,
  );
  expect(screen.queryByTestId('loaded')).toBeNull();
  expect((await screen.findByRole('navigation', { name: 'Rubriques' })).querySelectorAll('button')).toHaveLength(3);
  expect(screen.getByRole('button', { name: 'Ajouter une période' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  await act(async () => { release(); });
  expect(await screen.findByTestId('loaded')).toBeInTheDocument();
});
