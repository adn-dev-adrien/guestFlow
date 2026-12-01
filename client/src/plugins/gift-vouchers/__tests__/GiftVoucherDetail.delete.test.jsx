// specs/gift-vouchers/gift-voucher-delete-and-hide-finished.md rules 1-3, 8 — « Supprimer le bon » replaces « Annuler le bon » on a cancelled voucher, disabled with the server's hint while
// a refund is owed; the confirmation says what stays in the books; the deletion closes the panel (`onDeleted`), also when the voucher is already gone.
import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import GiftVoucherDetail from '../GiftVoucherDetail';
import { detail, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    get: vi.fn(), reveal: vi.fn(), cancel: vi.fn(), remove: vi.fn(), settleRefund: vi.fn(),
  },
}));

beforeEach(() => { vi.clearAllMocks(); });

const HINT = 'Marquer d’abord le remboursement effectué.';
const cancelled = (over = {}) => detail({
  state: 'cancelled', canCancel: false, canDownload: false, balanceCents: 0, canDelete: true, deleteHint: null, refunds: [{
    id: 9, amountCents: 15000, openedOn: '2026-11-15', settledOn: '2026-11-16', settledBy: 'Adrien', // date-literal-ok: a payload the mocked server answers; the screen only shows it
  }], ...over,
});

test('a voucher that is not cancelled keeps « Annuler le bon » and offers no deletion', () => {
  renderWithShell(<GiftVoucherDetail voucher={detail({ canDelete: false, deleteHint: null })} onChange={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Annuler le bon' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Supprimer le bon' })).not.toBeInTheDocument();
});

test('a cancelled voucher offers « Supprimer le bon » in place of « Annuler le bon », disabled with the server hint while a refund is owed', () => {
  renderWithShell(<GiftVoucherDetail voucher={cancelled({ canDelete: false, deleteHint: HINT })} onChange={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Annuler le bon' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Supprimer le bon' })).toBeDisabled();
  expect(screen.getByText(HINT)).toBeInTheDocument();
});

test('the confirmation names the voucher and what stays in the books; « Garder » deletes nothing', async () => {
  renderWithShell(<GiftVoucherDetail voucher={cancelled()} onChange={vi.fn()} onDeleted={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Supprimer le bon' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Supprimer le bon BC-2026-0001 ?');
  expect(dialog).toHaveTextContent('Le bon disparaît de la liste. Sa vente, son avoir et son historique restent en comptabilité.');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Garder' }));
  expect(giftVouchersApi.remove).not.toHaveBeenCalled();
});

test('confirming deletes on the server, announces it and closes the panel', async () => {
  giftVouchersApi.remove.mockResolvedValue({ ok: true });
  const onDeleted = vi.fn();
  renderWithShell(<GiftVoucherDetail voucher={cancelled()} onChange={vi.fn()} onDeleted={onDeleted} />);
  await userEvent.click(screen.getByRole('button', { name: 'Supprimer le bon' }));
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(giftVouchersApi.remove).toHaveBeenCalledWith(1));
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  expect(await screen.findByText('Bon supprimé.')).toBeInTheDocument();
});

test('a voucher already deleted elsewhere (404) closes the panel too', async () => {
  giftVouchersApi.remove.mockRejectedValue(Object.assign(new Error('Bon introuvable.'), { code: 'VOUCHER_NOT_FOUND' }));
  const onDeleted = vi.fn();
  renderWithShell(<GiftVoucherDetail voucher={cancelled()} onChange={vi.fn()} onDeleted={onDeleted} />);
  await userEvent.click(screen.getByRole('button', { name: 'Supprimer le bon' }));
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
});

test('another refusal keeps the panel open and shows the server sentence', async () => {
  giftVouchersApi.remove.mockRejectedValue(Object.assign(new Error(HINT), { code: 'REFUND_STILL_OWED' }));
  const onDeleted = vi.fn();
  renderWithShell(<GiftVoucherDetail voucher={cancelled()} onChange={vi.fn()} onDeleted={onDeleted} />);
  await userEvent.click(screen.getByRole('button', { name: 'Supprimer le bon' }));
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
  expect(await screen.findByText(HINT)).toBeInTheDocument();
  expect(onDeleted).not.toHaveBeenCalled();
});
