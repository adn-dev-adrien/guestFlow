// specs/gift-vouchers/gift-voucher-delete-and-hide-finished.md rule 17 — the hint under the disabled « Annuler le bon » is the server's cancelHint, never a sentence picked by the client.
import React from 'react';
import { screen } from '@testing-library/react';
import GiftVoucherDetail from '../GiftVoucherDetail';
import { detail, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    get: vi.fn(), reveal: vi.fn(), cancel: vi.fn(), remove: vi.fn(), settleRefund: vi.fn(),
  },
}));

test('an expired voucher shows the server’s expired sentence, not « déjà servi »', () => {
  renderWithShell(<GiftVoucherDetail voucher={detail({ canCancel: false, cancelHint: 'Ce bon est expiré : il ne peut plus être annulé.' })} onChange={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Annuler le bon' })).toBeDisabled();
  expect(screen.getByText('Ce bon est expiré : il ne peut plus être annulé.')).toBeInTheDocument();
  expect(screen.queryByText(/déjà servi/)).not.toBeInTheDocument();
});

test('a used voucher shows the server’s « déjà servi » sentence; a cancellable one shows no hint', () => {
  const { unmount } = renderWithShell(<GiftVoucherDetail voucher={detail({ canCancel: false, cancelHint: 'Ce bon a déjà servi : il ne peut plus être annulé.' })} onChange={vi.fn()} />);
  expect(screen.getByText('Ce bon a déjà servi : il ne peut plus être annulé.')).toBeInTheDocument();
  unmount();
  renderWithShell(<GiftVoucherDetail voucher={detail({ canCancel: true, cancelHint: null })} onChange={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Annuler le bon' })).toBeEnabled();
  expect(screen.queryByText(/ne peut plus être annulé/)).not.toBeInTheDocument();
});
