// specs/design-system/field-labels-and-notes.md rule 6 — FieldNote: a note under a group of fields or a switch.
import React from 'react';
import { render, screen } from '@testing-library/react';
import FieldNote from '../FieldNote';

test('renders its text', () => {
  render(<FieldNote>Le séjour est payé en une fois.</FieldNote>);
  expect(screen.getByText('Le séjour est payé en une fois.')).toBeInTheDocument();
});

test('forwards the id (aria-describedby target) and the role', () => {
  render(<><input aria-label="Sans acompte" aria-describedby="why" /><FieldNote id="why" role="status">Verrouillé.</FieldNote></>);
  expect(screen.getByRole('status')).toHaveAttribute('id', 'why');
  expect(screen.getByLabelText('Sans acompte')).toHaveAccessibleDescription('Verrouillé.');
});

test('never carries a negative top margin', () => {
  render(<FieldNote sx={{ mb: 1 }}>Note</FieldNote>);
  expect(getComputedStyle(screen.getByText('Note')).marginTop).not.toMatch(/^-/);
});

test('takes the helper inset under fields, none under a switch (flush)', () => {
  render(<><FieldNote>Sous des cases</FieldNote><FieldNote flush>Sous un interrupteur</FieldNote></>);
  expect(getComputedStyle(screen.getByText('Sous des cases')).marginLeft).toBe('14px');
  expect(getComputedStyle(screen.getByText('Sous un interrupteur')).marginLeft).toBe('0px');
});
