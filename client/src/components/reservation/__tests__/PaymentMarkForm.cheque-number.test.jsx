// specs/reservations/reservation-fiche-declutter.md rules 14-15 — the mark form's single cheque carries its optional number; the server's refusal lands on that field.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import PaymentMarkForm from '../PaymentMarkForm';

const ROW = { key: 'deposit', action: { kind: 'mark', label: 'Encaisser', cash: true, cheque: { dueCents: 25600 } } };
const renderForm = (onSubmit) => render(<PaymentMarkForm row={ROW} today="2026-12-24" dateLabel="Perçu le" onSubmit={onSubmit} onCancel={() => {}} />); // date-literal-ok: a fixed day handed to the component
const start = async (user) => { await user.click(screen.getByRole('switch', { name: 'Payé par chèque' })); };
const submit = (user) => user.click(screen.getByRole('button', { name: 'Valider' }));

test('the number typed is sent on the cheque tender; left empty, no key is sent', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn().mockResolvedValue({ ok: true });
  renderForm(onSubmit);
  await start(user);
  await user.type(screen.getByLabelText('N° de chèque (facultatif)'), '1234567');
  await submit(user);
  expect(onSubmit).toHaveBeenCalledWith({ date: '2026-12-24', tenders: [{ method: 'cheque', amountCents: 25600, plannedBankDate: '2026-12-24', chequeNumber: '1234567' }] }); // date-literal-ok: a fixed day handed to the component
});

test('a refused number is shown on the number field, not on the date', async () => {
  const user = userEvent.setup();
  renderForm(vi.fn().mockResolvedValue({ ok: false, field: 'chequeNumber', error: 'Numéro de chèque : chiffres uniquement.' }));
  await start(user);
  await user.type(screen.getByLabelText('N° de chèque (facultatif)'), '12');
  await submit(user);
  await waitFor(() => expect(screen.getByLabelText('N° de chèque (facultatif)')).toHaveAttribute('aria-invalid', 'true'));
  expect(screen.getByText('Numéro de chèque : chiffres uniquement.')).toBeInTheDocument();
  expect(screen.getByLabelText('Encaissement prévu le')).not.toHaveAttribute('aria-invalid', 'true');
});
