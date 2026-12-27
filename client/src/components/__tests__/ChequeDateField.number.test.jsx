// specs/reservations/reservation-fiche-declutter.md rules 14-15, §6 — « N° de chèque (facultatif) » beside the planned date: typed, stacked on phones, the server's refusal on it.
import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ChequeDateField from '../ChequeDateField';

function Host({ numberError = '' }) {
  const [number, setNumber] = useState('');
  return <ChequeDateField value={null} receivedDate="2026-12-24" onChange={() => {}} number={number} onNumberChange={setNumber} numberError={numberError} />; // date-literal-ok: a fixed day handed to the component
}
const field = () => screen.getByLabelText('N° de chèque (facultatif)');

test('the field is optional, numeric, and says where to read the number', () => {
  render(<Host />);
  expect(field()).toHaveAttribute('inputmode', 'numeric');
  expect(field()).not.toBeRequired();
  expect(screen.getByText('Les 7 premiers chiffres en bas du chèque.')).toBeInTheDocument();
  fireEvent.change(field(), { target: { value: '0012345' } });
  expect(field()).toHaveValue('0012345');
});

test('the server refusal sits on the number field until it is edited, the date field stays calm', () => {
  render(<Host numberError="Numéro de chèque : chiffres uniquement." />);
  expect(screen.getByText('Numéro de chèque : chiffres uniquement.')).toBeInTheDocument();
  expect(field()).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByLabelText('Encaissement prévu le')).not.toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(field(), { target: { value: '12' } });
  expect(screen.queryByText('Numéro de chèque : chiffres uniquement.')).toBeNull();
});

test('without a number handler the number field is not drawn', () => {
  render(<ChequeDateField value={null} receivedDate="2026-12-24" onChange={() => {}} />); // date-literal-ok: a fixed day handed to the component
  expect(screen.queryByLabelText('N° de chèque (facultatif)')).toBeNull();
});
