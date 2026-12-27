// specs/planning/planning-two-views.md rule 20 (2026-12-26, planning-7) — on a phone the filter is the icon alone while all the properties are shown,
// and carries the property's name once one is kept.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import PlanningPropertyFilter from '../PlanningPropertyFilter';

const properties = [{ id: 1, name: 'La Granja' }, { id: 2, name: 'Aventura lodge' }];

beforeEach(() => {
  window.matchMedia = (query) => ({
    matches: query.includes('max-width'), media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  });
});
afterAll(() => { delete window.matchMedia; });

test('a filter in force names the property beside the icon', () => {
  render(<PlanningPropertyFilter properties={properties} value={2} onChange={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Logement : Aventura lodge' })).toHaveTextContent('Aventura lodge');
});

test('all the properties: the icon alone, no name', () => {
  render(<PlanningPropertyFilter properties={properties} value={null} onChange={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Logement : Tous les logements' })).not.toHaveTextContent('Tous');
});
