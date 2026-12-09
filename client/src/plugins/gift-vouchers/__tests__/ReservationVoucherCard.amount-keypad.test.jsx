// specs/gift-vouchers/gift-vouchers.md rules 40-41 — the fiche card's amount field opens a decimal keypad on a phone, and the field raises no React warning.
import React from 'react';
import { screen } from '@testing-library/react';
import giftVouchersApi from '../giftVouchersApi';
import ReservationVoucherCard from '../ReservationVoucherCard';
import { renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    getStay: vi.fn(), payStay: vi.fn(), undoStayPayment: vi.fn(), recreditStay: vi.fn(),
  },
}));

test('the amount field is a decimal keypad and the card raises no console error', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  giftVouchersApi.getStay.mockResolvedValue({
    reservationId: 5, kind: 'reservation', canPay: true, owedCents: 25000, lines: [],
  });
  renderWithShell(<ReservationVoucherCard reservationId={5} reloadFinance={vi.fn()} />);
  const amount = await screen.findByLabelText('Montant (€)');
  expect(amount).toHaveAttribute('inputmode', 'decimal');
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});
