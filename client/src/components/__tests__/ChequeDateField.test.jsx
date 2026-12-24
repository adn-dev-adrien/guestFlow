// specs/payments/cheque-planned-bank-date.md rules 3-4 — « Encaissement prévu le »: prefilled with the received day, kept once typed, the server's refusal on it.
import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ChequeDateField from '../ChequeDateField';

function Host({ receivedDate, error = '' }) {
  const [value, setValue] = useState(null);
  return <ChequeDateField value={value} receivedDate={receivedDate} onChange={setValue} error={error} />;
}
const field = () => screen.getByLabelText('Encaissement prévu le');
const type = (value) => fireEvent.change(field(), { target: { value } });

test('untouched, the date follows the received day; typed, it stays', () => {
  const { rerender } = render(<Host receivedDate="2026-12-24" />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(field()).toHaveValue('2026-12-24'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(screen.getByText('La date réelle viendra du rapprochement bancaire.')).toBeInTheDocument();
  rerender(<Host receivedDate="2026-12-20" />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(field()).toHaveValue('2026-12-20'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  type('2027-01-15'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  rerender(<Host receivedDate="2026-12-22" />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(field()).toHaveValue('2027-01-15'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
});

test('an emptied date says it is missing', () => {
  render(<Host receivedDate="2026-12-24" />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  type('');
  expect(screen.getByText('Date d’encaissement prévue manquante.')).toBeInTheDocument();
});

test('the server refusal is shown on the field until the date is edited', () => {
  render(<Host receivedDate="2026-12-24" error="L'encaissement ne peut pas précéder la réception du chèque." />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(screen.getByText(/ne peut pas précéder/)).toBeInTheDocument();
  expect(field()).toHaveAttribute('aria-invalid', 'true');
  type('2026-12-28'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(screen.queryByText(/ne peut pas précéder/)).toBeNull();
});
