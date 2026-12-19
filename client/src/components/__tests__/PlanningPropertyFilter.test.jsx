// specs/planning/planning-two-views.md rule 4 — the property filter of the planning bar.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import PlanningPropertyFilter from '../PlanningPropertyFilter';

const properties = [{ id: 1, name: 'La Granja' }, { id: 2, name: 'Aventura lodge' }];

test('names the choice, opens the menu and reports the property picked, or null for all', () => {
  const onChange = vi.fn();
  render(<PlanningPropertyFilter properties={properties} value={2} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'Logement : Aventura lodge' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'La Granja' }));
  expect(onChange).toHaveBeenLastCalledWith(1);
  fireEvent.click(screen.getByRole('button', { name: 'Logement : Aventura lodge' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Tous les logements' }));
  expect(onChange).toHaveBeenLastCalledWith(null);
});

test('no value reads « Tous les logements »', () => {
  render(<PlanningPropertyFilter properties={properties} value={null} onChange={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Logement : Tous les logements' })).toBeInTheDocument();
});
