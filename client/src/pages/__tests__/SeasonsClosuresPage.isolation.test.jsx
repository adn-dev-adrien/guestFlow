// specs/plugins/plugins-phase-4-registry.md rule 44 — a plugin section that throws leaves the page bar and the other sections up.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import { vi } from 'vitest';

const Throws = () => { throw new Error('boom'); };
vi.mock('../../plugins/sdk/useSlot', () => ({
  useSlot: () => [{
    key: 'school', pluginId: 'school-holidays', label: 'Vacances scolaires', description: 'Zones', Icon: () => null, tone: 'warning', addLabel: 'Ajouter', Component: Throws, fetchCount: async () => 0,
  }],
}));
vi.mock('../EstablishmentClosuresPage', () => ({ default: () => <div>closures</div> }));
vi.mock('../OperatorAbsencesPage', () => ({ default: () => <div>absences</div> }));
vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getEstablishmentClosures: vi.fn().mockResolvedValue([]), getAbsences: vi.fn().mockResolvedValue([]), getClosuresWording: vi.fn().mockResolvedValue({ closures: { stops: [], goes: [] }, absences: { stops: [], goes: [], emptyMessage: '' } }) } }));

import SeasonsClosuresPage from '../SeasonsClosuresPage';
import RouteErrorBoundary from '../../components/ErrorBoundary';

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

test('a throwing plugin section does not reach the route error screen', async () => {
  render(
    <MemoryRouter initialEntries={['/parametres/vacances-fermetures/school']}>
      <RouteErrorBoundary>
        <p>coque</p>
        <Routes><Route path="/parametres/vacances-fermetures/:section?" element={<SeasonsClosuresPage />} /></Routes>
      </RouteErrorBoundary>
    </MemoryRouter>,
  );
  expect(screen.getByText('coque')).toBeInTheDocument();
  expect(await screen.findByRole('navigation', { name: 'Rubriques' })).toBeInTheDocument();
  expect(screen.queryByText(/Une erreur est survenue/)).toBeNull();
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[plugin:school-holidays]'), expect.any(Error));
});
