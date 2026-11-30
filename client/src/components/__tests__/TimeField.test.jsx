// specs/design-system/field-labels-and-notes.md rule 2 — TimeField: native time / datetime-local, raised title.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import TimeField from '../TimeField';

test('renders a native time input with its title raised, even when empty', () => {
  render(<TimeField label="Heure" value="" onChange={() => {}} />);
  expect(screen.getByLabelText('Heure')).toHaveAttribute('type', 'time');
  expect(screen.getByText('Heure', { selector: 'label' })).toHaveAttribute('data-shrink', 'true');
});

test('dateTime switches to a datetime-local input', () => {
  render(<TimeField dateTime label="Date et heure" value="" onChange={() => {}} />);
  expect(screen.getByLabelText('Date et heure')).toHaveAttribute('type', 'datetime-local');
});

test('forwards the change and the TextField props (helperText, htmlInput)', () => {
  const onChange = vi.fn();
  render(<TimeField label="Heure" value="" onChange={onChange} helperText="Aide" slotProps={{ htmlInput: { step: 900 } }} />);
  fireEvent.change(screen.getByLabelText('Heure'), { target: { value: '09:30' } });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Aide')).toBeInTheDocument();
  expect(screen.getByLabelText('Heure')).toHaveAttribute('step', '900');
});
