// specs/payments/cheque-planned-bank-date.md rules 3-6 — the planned bank date of a cheque line of « Plusieurs moyens ».
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import TenderLines, { tendersForDue } from '../TenderLines';

const INITIAL = [
  { method: 'card', amountCents: 6000, internal: false },
  { method: 'cash', amountCents: 4000, internal: false },
];
const setup = (props = {}) => {
  const onChange = vi.fn();
  const view = render(<TenderLines dueCents={10000} initialTenders={INITIAL} receivedDate="2026-12-24" onChange={onChange} {...props} />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  return { onChange, view, last: () => onChange.mock.calls.at(-1)[0] };
};
const chooseCheque = () => fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'cheque' } });
const field = () => screen.getByLabelText('Encaissement prévu le');

test('a cheque line shows the date, prefilled with the received day, and sends it; no other line carries it', () => {
  const { last } = setup();
  chooseCheque();
  expect(field()).toHaveValue('2026-12-24'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(last().tenders).toEqual([
    { method: 'cheque', amountCents: 6000, internal: false, plannedBankDate: '2026-12-24' }, // date-literal-ok: a fixed day handed to the component, nothing compares it with today
    { method: 'cash', amountCents: 4000, internal: false },
  ]);
});

test('an emptied date blocks the submit', () => {
  const { last } = setup();
  chooseCheque();
  fireEvent.change(field(), { target: { value: '' } });
  expect(last().canSubmit).toBe(false);
});

test('a correction keeps the stored date, and so does the report re-split for another amount and a restored draft', () => {
  const { last } = setup({ initialTenders: [{ method: 'cheque', amountCents: 10000, internal: false, plannedBankDate: '2027-01-15' }] }); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(field()).toHaveValue('2027-01-15'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(tendersForDue(last(), 10000).tenders[0].plannedBankDate).toBe('2027-01-15'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  const draft = last().draft;
  const again = vi.fn();
  render(<TenderLines dueCents={10000} initialDraft={draft} receivedDate="2026-12-30" onChange={again} />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  expect(again.mock.calls.at(-1)[0].tenders[0].plannedBankDate).toBe('2027-01-15'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
});

test('the server refusal is shown under the cheque line', () => {
  setup({ chequeError: 'Date trop lointaine : un an au plus après la réception.' });
  chooseCheque();
  expect(screen.getByText(/Date trop lointaine/)).toBeInTheDocument();
});

test('rule 23: a cheque recorded without a planned date is corrected as it is; choosing « Chèque » again asks for one', () => {
  const { last } = setup({ initialTenders: [{ method: 'cheque', amountCents: 10000, internal: false }] });
  expect(screen.queryByLabelText('Encaissement prévu le')).toBeNull();
  expect(last()).toMatchObject({ canSubmit: true, tenders: [{ method: 'cheque', amountCents: 10000, internal: false }] });
  expect(last().tenders[0]).not.toHaveProperty('plannedBankDate');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'card' } });
  chooseCheque();
  expect(last().tenders[0].plannedBankDate).toBe('2026-12-24'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
});
