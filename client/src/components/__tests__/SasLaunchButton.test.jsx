// specs/planning/dashboard-events-fiche-and-sas.md rule 4 — the SAS button: icon and words per side and state, the reception lock,
// and a click that never reaches the card or tile around it.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import SasLaunchButton from '../SasLaunchButton';

test.each([
  ['arrival', false, 'Accueil'],
  ['arrival', true, 'Revoir l’accueil'],
  ['departure', false, 'Départ'],
  ['departure', true, 'Revoir le départ'],
])('%s, done=%s reads « %s »', (side, done, label) => {
  render(<SasLaunchButton side={side} done={done} onOpen={vi.fn()} />);
  expect(screen.getByRole('button', { name: label })).toBeEnabled();
});

test('a done SAS draws the green check, an open one the checklist', () => {
  const { rerender } = render(<SasLaunchButton side="arrival" onOpen={vi.fn()} />);
  expect(screen.getByTestId('ChecklistIcon')).toBeInTheDocument();
  rerender(<SasLaunchButton side="arrival" done onOpen={vi.fn()} />);
  expect(screen.getByTestId('CheckCircleIcon')).toBeInTheDocument();
});

test('a locked button is disabled and carries the reason of the lock', () => {
  const onOpen = vi.fn();
  render(<SasLaunchButton side="departure" lock="future" onOpen={onOpen} />);
  const button = screen.getByRole('button', { name: 'Check-out à venir — modifiable le jour du départ' });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(onOpen).not.toHaveBeenCalled();
});

test('lockMode picks the wording of a bath session', () => {
  render(<SasLaunchButton side="arrival" lock="done" lockMode="session" onOpen={vi.fn()} />);
  expect(screen.getByRole('button', { name: /Accueil déjà fait/ })).toBeDisabled();
});

test('a click opens the SAS and does not reach the parent', () => {
  const onOpen = vi.fn();
  const parent = vi.fn();
  render(<div onClick={parent}><SasLaunchButton side="arrival" onOpen={onOpen} /></div>);
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(parent).not.toHaveBeenCalled();
});

test('the button is at least 44 px: compact keeps a 32 px icon in a 0.75 padding', () => {
  render(<SasLaunchButton side="arrival" compact onOpen={vi.fn()} />);
  const style = window.getComputedStyle(screen.getByRole('button', { name: 'Accueil' }));
  expect(style.padding).toBe('6px');
});
