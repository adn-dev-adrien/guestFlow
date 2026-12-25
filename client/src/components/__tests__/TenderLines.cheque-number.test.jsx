// specs/reservations/reservation-fiche-declutter.md rules 14-16 — the cheque number of a line of « Plusieurs moyens »: sent when typed, prefilled on a correction,
// sent as null when a correction clears it, dropped with the method.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import TenderLines from '../TenderLines';

const CARD_CASH = [{ method: 'card', amountCents: 6000, internal: false }, { method: 'cash', amountCents: 4000, internal: false }];
const setup = (props = {}) => {
  const onChange = vi.fn();
  render(<TenderLines dueCents={10000} initialTenders={CARD_CASH} receivedDate="2026-12-24" onChange={onChange} {...props} />); // date-literal-ok: a fixed day handed to the component
  return () => onChange.mock.calls.at(-1)[0];
};
const numberField = () => screen.getByLabelText('N° de chèque (facultatif)');

test('a typed number rides on the cheque line only; without one the line carries no key', () => {
  const last = setup();
  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'cheque' } });
  expect(last().tenders[0]).not.toHaveProperty('chequeNumber');
  fireEvent.change(numberField(), { target: { value: '1234567' } });
  expect(last().tenders).toEqual([
    { method: 'cheque', amountCents: 6000, internal: false, plannedBankDate: '2026-12-24', chequeNumber: '1234567' }, // date-literal-ok: a fixed day handed to the component
    { method: 'cash', amountCents: 4000, internal: false },
  ]);
});

test('a correction is prefilled with the stored number; clearing it sends null so the server drops it', () => {
  const last = setup({ initialTenders: [{ method: 'cheque', amountCents: 10000, internal: false, plannedBankDate: '2027-01-15', chequeNumber: '0042' }] }); // date-literal-ok: a fixed day handed to the component
  expect(numberField()).toHaveValue('0042');
  expect(last().tenders[0].chequeNumber).toBe('0042');
  fireEvent.change(numberField(), { target: { value: '' } });
  expect(last().tenders[0].chequeNumber).toBeNull();
});

test('a correction that never touched the number sends the stored one; a cheque without number sends none', () => {
  const last = setup({ initialTenders: [{ method: 'cheque', amountCents: 10000, internal: false, plannedBankDate: '2027-01-15' }] }); // date-literal-ok: a fixed day handed to the component
  expect(numberField()).toHaveValue('');
  expect(last().tenders[0]).not.toHaveProperty('chequeNumber');
});

test('the server refusal of the number is shown under the cheque line', () => {
  setup({ chequeNumberError: 'Numéro de chèque : chiffres uniquement.' });
  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'cheque' } });
  expect(screen.getByText('Numéro de chèque : chiffres uniquement.')).toBeInTheDocument();
});

test('choosing another method drops the number', () => {
  const last = setup({ initialTenders: [{ method: 'cheque', amountCents: 10000, internal: false, plannedBankDate: '2027-01-15', chequeNumber: '0042' }] }); // date-literal-ok: a fixed day handed to the component
  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'card' } });
  expect(last().tenders[0]).toEqual({ method: 'card', amountCents: 10000, internal: false });
});

test('a correction that leaves the cheque and comes back to it without a number clears the stored one', () => {
  const last = setup({ initialTenders: [{ method: 'cheque', amountCents: 10000, internal: false, plannedBankDate: '2027-01-15', chequeNumber: '0042' }] }); // date-literal-ok: a fixed day handed to the component
  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'card' } });
  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'cheque' } });
  expect(numberField()).toHaveValue('');
  expect(last().tenders[0].chequeNumber).toBeNull();
});
