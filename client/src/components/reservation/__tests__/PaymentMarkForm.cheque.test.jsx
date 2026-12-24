// specs/payments/cheque-planned-bank-date.md rules 2, 6 — the ledger's mark form: « Payé par chèque » and the method « Chèque ».
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import PaymentMarkForm from '../PaymentMarkForm';

const ROW = { key: 'deposit', action: { kind: 'mark', label: 'Marquer payé', cash: true, cheque: { dueCents: 25600 } } };
const renderForm = (props = {}) => {
  const onSubmit = vi.fn().mockResolvedValue({ ok: true });
  render(<PaymentMarkForm row={ROW} today="2026-12-24" dateLabel="Perçu le" onSubmit={onSubmit} onCancel={() => {}} {...props} />); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  return onSubmit;
};
const toggle = (name) => screen.getByRole('switch', { name });
const submit = (user) => user.click(screen.getByRole('button', { name: 'Valider' }));

test('the switch is off by default; on, it sends one cheque tender of the row amount with the planned date', async () => {
  const user = userEvent.setup();
  const onSubmit = renderForm();
  expect(toggle('Payé par chèque')).not.toBeChecked();
  expect(screen.queryByLabelText('Encaissement prévu le')).toBeNull();
  await user.click(toggle('Payé par chèque'));
  expect(screen.getByLabelText('Encaissement prévu le')).toHaveValue('2026-12-24'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  await submit(user);
  expect(onSubmit).toHaveBeenCalledWith({ date: '2026-12-24', tenders: [{ method: 'cheque', amountCents: 25600, plannedBankDate: '2026-12-24' }] }); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
});

test('the cheque and the caisse interne switches exclude each other', async () => {
  const user = userEvent.setup();
  renderForm();
  await user.click(toggle('Payé par chèque'));
  await user.click(toggle('Caisse interne'));
  expect(toggle('Payé par chèque')).not.toBeChecked();
  expect(screen.queryByLabelText('Encaissement prévu le')).toBeNull();
  await user.click(toggle('Payé par chèque'));
  expect(toggle('Caisse interne')).not.toBeChecked();
});

test('no switch on a row without `action.cheque`', () => {
  renderForm({ row: { key: 'refund', action: { kind: 'mark', label: 'Marquer payé' } } });
  expect(screen.queryByRole('switch', { name: 'Payé par chèque' })).toBeNull();
});

test('a refused planned date is shown on its field', async () => {
  const user = userEvent.setup();
  renderForm({ onSubmit: vi.fn().mockResolvedValue({ ok: false, field: 'plannedBankDate', error: 'Date trop lointaine : un an au plus après la réception.' }) });
  await user.click(toggle('Payé par chèque'));
  await submit(user);
  await waitFor(() => expect(screen.getByLabelText('Encaissement prévu le')).toHaveAttribute('aria-invalid', 'true'));
  expect(screen.getByText(/Date trop lointaine/)).toBeInTheDocument();
});
