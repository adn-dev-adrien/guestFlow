// specs/design-system/field-labels-and-notes.md rule 5 — the departure note is the helper text of « Date de départ », not a
// line pulled up under the dates grid (it slid under the field's border on Safari).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

vi.mock('../../MiniPlanningStrip', () => ({ default: () => <div data-testid="mini-planning-strip" /> }));

import { ReservationFormProvider } from '../ReservationFormContext';
import StaySection from '../StaySection';
import { makeMockContext } from './mockReservationForm';

const NOTE = { minNights: 2, propertyId: 1, propertyName: 'Granja', seasonLabel: 'Moyenne' };

const renderWith = (departureNote) => render(
  <ReservationFormProvider value={makeMockContext({ departureNote })}><StaySection /></ReservationFormProvider>,
);

test('rule 5 — the note belongs to the departure field and describes it', () => {
  renderWith(NOTE);
  const departure = screen.getByLabelText('Date de départ');
  const note = screen.getByTestId('departure-note');
  expect(note).toHaveTextContent('Départ posé à 2 nuits : minimum Granja en Moyenne.');
  expect(note.closest('.MuiFormControl-root')).toBe(departure.closest('.MuiFormControl-root'));
  expect(departure).toHaveAccessibleDescription('Départ posé à 2 nuits : minimum Granja en Moyenne.');
});

test('rule 5 — no note, no helper under the departure field', () => {
  renderWith(null);
  expect(screen.queryByTestId('departure-note')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Date de départ')).not.toHaveAccessibleDescription();
});
