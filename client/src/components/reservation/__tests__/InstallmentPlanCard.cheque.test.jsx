// specs/payments/cheque-planned-bank-date.md rules 3, 6 — an installment paid by « Chèque » records one cheque with its planned bank date.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import DialogProvider from '../../DialogProvider';
import InstallmentPlanCard from '../InstallmentPlanCard';
import { reservationsApi } from '../../../services/reservationsApi';
import { closedPlan } from './installmentPlanFixtures';

vi.mock('../../../services/paymentsApi', () => ({ __esModule: true, paymentsApi: { sendInstallmentRequest: vi.fn() } }));
vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { putInstallments: vi.fn(), deleteInstallments: vi.fn(), markInstallmentPaid: vi.fn() } }));

test('« Chèque » asks for the planned date and sends the single cheque tender', async () => {
  reservationsApi.markInstallmentPaid.mockResolvedValue({ plan: closedPlan() });
  const user = userEvent.setup();
  render(
    <DialogProvider>
      {/* date-literal-ok: a fixed day handed to the component, nothing compares it with today */}
      <InstallmentPlanCard reservationId={7} plan={closedPlan()} today="2026-12-24" disabled={false} onPlanChange={() => {}} onMoneyChanged={() => {}} />
    </DialogProvider>,
  );
  await user.click(screen.getAllByRole('button', { name: /Marquer payée/ })[0]);
  expect(screen.queryByLabelText('Encaissement prévu le')).toBeNull();
  await user.selectOptions(screen.getByLabelText('Mode de paiement'), 'cheque');
  expect(screen.getByLabelText('Encaissement prévu le')).toHaveValue('2026-12-24'); // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  await user.click(screen.getByRole('button', { name: 'Valider' }));
  await waitFor(() => expect(reservationsApi.markInstallmentPaid).toHaveBeenCalledWith(7, 41, {
    paidDate: '2026-12-24', tenders: [{ method: 'cheque', amountCents: 30000, plannedBankDate: '2026-12-24' }], // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  }));
});
