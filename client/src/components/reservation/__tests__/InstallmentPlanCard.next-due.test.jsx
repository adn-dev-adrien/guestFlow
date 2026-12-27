// specs/reservations/reservation-fiche-declutter.md rules 11, 12 — only the installment to collect next has the filled button; « Encaisser » of the summary opens its form once.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import DialogProvider from '../../DialogProvider';
import InstallmentPlanCard from '../InstallmentPlanCard';
import { closedPlan } from './installmentPlanFixtures';

const show = (props) => render(
  <DialogProvider>
    {/* date-literal-ok: a fixed day handed to the component, nothing compares it with today */}
    <InstallmentPlanCard reservationId={7} plan={closedPlan()} today="2026-12-24" onPlanChange={() => {}} onMoneyChanged={() => {}} {...props} />
  </DialogProvider>,
);
const payButton = (n) => within(screen.getByTestId(`installment-${n}`)).getByRole('button', { name: 'Marquer payée' });

test('one filled button, the next installment', () => {
  const [first, second] = closedPlan().installments.filter((i) => i.status !== 'paid').map((i) => i.number);
  show({ nextDueKey: `installment-${first}` });
  expect(payButton(first).className).not.toBe(payButton(second).className);
});

test('a request opens the form of its installment and is reported taken', () => {
  const onCollected = vi.fn();
  const [first] = closedPlan().installments.filter((i) => i.status !== 'paid');
  show({ collect: { number: first.number, nonce: 1 }, onCollected });
  expect(screen.getByLabelText('Mode de paiement')).toBeInTheDocument();
  expect(onCollected).toHaveBeenCalledTimes(1);
});
