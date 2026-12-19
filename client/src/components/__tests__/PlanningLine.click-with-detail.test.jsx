// specs/planning/planning-two-views.md rule 15 — on the home and « Réservations à venir » a click opens the fiche and the detail
// stays drawn under the line; on the planning (no onClick) the detail folds.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
vi.mock('../../plugins/sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));
import PlanningLine from '../PlanningLine';
import ReservationCard from '../ReservationCard';

test('a line with a detail and an onClick opens what onClick says and never folds', () => {
  const onClick = vi.fn();
  render(<PlanningLine title="Camille" icon={<span />} detail={<p>Lits : 1 double</p>} onClick={onClick} />);
  expect(screen.getByText('Lits : 1 double')).toBeInTheDocument();
  const line = screen.getByRole('button', { name: /Camille/ });
  expect(line).not.toHaveAttribute('aria-expanded');
  fireEvent.click(line);
  expect(onClick).toHaveBeenCalledTimes(1);
});

test('an unfolded line has no aria-controls, an open one points at its detail', () => {
  render(<PlanningLine title="Camille" icon={<span />} detail={<p>Lits : 1 double</p>} />);
  const line = screen.getByRole('button', { expanded: false });
  expect(line).not.toHaveAttribute('aria-controls');
  fireEvent.click(line);
  const id = screen.getByRole('button', { expanded: true }).getAttribute('aria-controls');
  expect(document.getElementById(id)).toHaveTextContent('Lits : 1 double');
});

test('the arrival card opens the fiche on a click with openOnClick, and folds without', () => {
  const stay = { id: 7, firstName: 'Camille', lastName: 'Martin', propertyName: 'Gîte', adults: 2, doubleBeds: 1, checkInTime: '16:00' };
  const open = vi.fn();
  const { rerender } = render(<ReservationCard reservation={stay} onToggleReady={vi.fn()} onOpenReservation={open} openOnClick />);
  fireEvent.click(screen.getByRole('button', { name: /Camille Martin/ }));
  expect(open).toHaveBeenCalledWith(7);
  expect(screen.getByText('1 double')).toBeInTheDocument();
  rerender(<ReservationCard reservation={stay} onToggleReady={vi.fn()} onOpenReservation={open} />);
  expect(screen.queryByText('1 double')).toBeNull();
  expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument();
});
