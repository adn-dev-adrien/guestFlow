// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 2 — a hold of a quote that is not a stay carries « Remettre en service »: a confirmation naming the quote,
// then the server's answer replaces the panel; a hold the server does not mark releasable carries nothing.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import GiftVoucherDetail from '../GiftVoucherDetail';
import giftVouchersApi from '../giftVouchersApi';
import { detail, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    get: vi.fn(), reveal: vi.fn(), cancel: vi.fn(), remove: vi.fn(), settleRefund: vi.fn(), releaseHold: vi.fn(),
  },
}));

const hold = (over = {}) => ({
  id: 7, kind: 'hold', label: 'Réservé sur une fiche', amountCents: -5000, date: '2026-12-16', actorName: 'Site', reservationId: null, note: null, releasable: true, quoteNumber: 'D-2026-0042', ...over, // date-literal-ok: a payload the mocked server answers; the screen only shows it
});

beforeEach(() => vi.clearAllMocks());

test('« Remettre en service » asks a confirmation naming the quote, then sends the hold and shows the answer', async () => {
  const answer = detail({ movements: [] });
  giftVouchersApi.releaseHold.mockResolvedValue(answer);
  const onChange = vi.fn();
  renderWithShell(<GiftVoucherDetail voucher={detail({ movements: [hold()] })} onChange={onChange} />);
  await userEvent.click(screen.getByRole('button', { name: 'Remettre en service' }));
  expect(screen.getByText(/devis D-2026-0042/)).toBeInTheDocument();
  expect(giftVouchersApi.releaseHold).not.toHaveBeenCalled();
  await userEvent.click(screen.getAllByRole('button', { name: 'Remettre en service' }).pop());
  await waitFor(() => expect(giftVouchersApi.releaseHold).toHaveBeenCalledWith(expect.anything(), 7));
  expect(onChange).toHaveBeenCalledWith(answer);
});

test('a hold the server does not mark releasable (the quote is a stay, or already given back) has no action', () => {
  renderWithShell(<GiftVoucherDetail voucher={detail({ movements: [hold({ releasable: false })] })} onChange={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Remettre en service' })).not.toBeInTheDocument();
});
