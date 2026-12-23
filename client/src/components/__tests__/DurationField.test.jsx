// specs/resources/resource-advised-ignition.md rules 7-8 — the hours + minutes field: reading, bounds and their reasons.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import DurationField from '../DurationField';

const setup = (props = {}) => {
  const onChange = vi.fn();
  render(<DurationField label="Montée en chauffe" helperText="Minimum pour réserver à froid" value={300} onChange={onChange} {...props} />);
  return {
    onChange,
    hours: screen.getByLabelText('Montée en chauffe, heures'),
    minutes: screen.getByLabelText('Montée en chauffe, minutes'),
  };
};

test('300 minutes read as 5 h and 0 min, with the reading under the field', () => {
  const { hours, minutes } = setup();
  expect(hours).toHaveValue('5');
  expect(minutes).toHaveValue('0');
  expect(hours).toHaveAttribute('inputmode', 'numeric');
  expect(screen.getByText('Minimum pour réserver à froid · 5 h 00 (300 min)')).toBeInTheDocument();
});

test('a valid edit reports the total in minutes, an emptied box counts as 0', () => {
  const { hours, minutes, onChange } = setup();
  fireEvent.change(hours, { target: { value: '1' } });
  expect(onChange).toHaveBeenLastCalledWith(60, null);
  fireEvent.change(minutes, { target: { value: '30' } });
  expect(onChange).toHaveBeenLastCalledWith(90, null);
  fireEvent.change(hours, { target: { value: '' } });
  expect(onChange).toHaveBeenLastCalledWith(30, null);
  fireEvent.change(hours, { target: { value: '24' } });
  fireEvent.change(minutes, { target: { value: '' } });
  expect(onChange).toHaveBeenLastCalledWith(1440, null);
});

test.each([
  ['25', '0', '24 h au plus'],
  ['2', '75', 'Minutes : 0 à 59'],
  ['24', '10', '24 h 00 au plus'],
  ['a', '0', 'Nombre entier attendu'],
  ['2', '1.5', 'Nombre entier attendu'],
])('%s h %s min is refused with its reason, never clamped', (h, m, reason) => {
  const { hours, minutes, onChange } = setup();
  fireEvent.change(hours, { target: { value: h } });
  fireEvent.change(minutes, { target: { value: m } });
  expect(onChange).toHaveBeenLastCalledWith(null, reason);
  expect(screen.getByText(reason)).toBeInTheDocument();
  expect(hours).toHaveValue(h);
  expect(minutes).toHaveValue(m);
});

test('with allowEmpty, both boxes empty mean no value and the heat-up shows as placeholder', () => {
  const onChange = vi.fn();
  render(<DurationField label="Allumage conseillé" value={480} allowEmpty placeholderMinutes={300} onChange={onChange} />);
  const h = screen.getByLabelText('Allumage conseillé, heures');
  const m = screen.getByLabelText('Allumage conseillé, minutes');
  expect(h).toHaveValue('8');
  fireEvent.change(h, { target: { value: '' } });
  fireEvent.change(m, { target: { value: '' } });
  expect(onChange).toHaveBeenLastCalledWith(null, null);
  expect(h).toHaveAttribute('placeholder', '5');
  expect(m).toHaveAttribute('placeholder', '0');
});

test('a reason from the caller shows in red, and a value changed from outside replaces the text', () => {
  const { rerender } = render(<DurationField label="Allumage" value={120} onChange={() => {}} error="Au moins la montée en chauffe" />);
  expect(screen.getByText('Au moins la montée en chauffe')).toBeInTheDocument();
  rerender(<DurationField label="Allumage" value={90} onChange={() => {}} />);
  expect(screen.getByLabelText('Allumage, heures')).toHaveValue('1');
  expect(screen.getByLabelText('Allumage, minutes')).toHaveValue('30');
});

test('a stored value already out of bounds is reported at once, so the form blocks the save', () => {
  const { onChange } = setup({ value: 2000 });
  expect(onChange).toHaveBeenCalledWith(null, '24 h au plus');
  expect(screen.getByText('24 h au plus')).toBeInTheDocument();
});
