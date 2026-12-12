// specs/site/promo-codes.md rule 17 — the voucher's detail says what was paid and the code behind it, worded by the server; a voucher bought with no code shows nothing of it.
import React from 'react';
import { screen } from '@testing-library/react';
import GiftVoucherDetail from '../GiftVoucherDetail';
import { detail, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    get: vi.fn(), reveal: vi.fn(), cancel: vi.fn(), remove: vi.fn(), settleRefund: vi.fn(),
  },
}));

test('a voucher bought with a code shows the amount paid and « Code promo NOEL25 : −12,00 € »', () => {
  renderWithShell(<GiftVoucherDetail
    voucher={detail({ amountCents: 12000, paidCents: 10800, promo: { code: 'NOEL25', discountCents: 1200, label: 'Code promo NOEL25 : −12,00 €' } })}
    onChange={vi.fn()}
  />);
  expect(screen.getByText(/Code promo NOEL25 : −12,00 €/)).toBeInTheDocument();
  expect(screen.getByText(/108,00/)).toBeInTheDocument();
});

test('a voucher bought without a code shows no promo line', () => {
  renderWithShell(<GiftVoucherDetail voucher={detail({ promo: null })} onChange={vi.fn()} />);
  expect(screen.queryByText(/Code promo/)).not.toBeInTheDocument();
});
