// specs/design-system/field-labels-and-notes.md rule 2 — DateField owns its raised title.
import React from 'react';
import { render, screen } from '@testing-library/react';
import DateField from '../DateField';

const labelOf = (text) => screen.getByText(text, { selector: 'label' });

test('the title stays raised on an empty date field', () => {
  render(<DateField label="Date" value="" onChange={() => {}} />);
  expect(labelOf('Date')).toHaveAttribute('data-shrink', 'true');
});

test('the title stays raised with a value too', () => {
  // date-literal-ok: a displayed value, never compared with today
  render(<DateField label="Date" value="2026-06-20" onChange={() => {}} />);
  expect(labelOf('Date')).toHaveAttribute('data-shrink', 'true');
});

test('a caller slotProps is merged: the bounds survive, the raised title is forced', () => {
  // date-literal-ok: a bound passed through to the input attribute, never compared with today
  render(<DateField label="Date" value="" onChange={() => {}} slotProps={{ htmlInput: { min: '2026-01-01' }, inputLabel: { shrink: false } }} />);
  expect(labelOf('Date')).toHaveAttribute('data-shrink', 'true');
  // date-literal-ok: the same pass-through bound
  expect(screen.getByLabelText('Date')).toHaveAttribute('min', '2026-01-01');
});
