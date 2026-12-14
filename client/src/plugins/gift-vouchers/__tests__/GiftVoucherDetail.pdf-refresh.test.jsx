// specs/gift-vouchers/gift-vouchers.md rule 26 (loop R2, RR2-8) — every read of the code leaves a « Code affiché » trace on the server:
// after « Télécharger le bon » and after a print, the detail is read again so the new row shows without a reload.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import GiftVoucherDetail from '../GiftVoucherDetail';
import { detail, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    get: vi.fn(), reveal: vi.fn(), downloadVoucher: vi.fn(), downloadVoucherPrint: vi.fn(), voucherPrintLayout: vi.fn(),
  },
}));
vi.mock('../../../services/dashboardApi', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, dashboardApi: { ...mod.dashboardApi, getToday: vi.fn().mockResolvedValue({ today: '2026-11-15' }) } }; // date-literal-ok: a payload the mocked server answers; the screen only shows it
});

beforeEach(() => { vi.clearAllMocks(); });

test('« Télécharger le bon » reads the voucher again', async () => {
  const fresh = detail({ number: 'BC-2026-0001' });
  giftVouchersApi.downloadVoucher.mockResolvedValue(undefined);
  giftVouchersApi.get.mockResolvedValue(fresh);
  const onChange = vi.fn();
  renderWithShell(<GiftVoucherDetail voucher={detail()} onChange={onChange} />);
  await userEvent.click(screen.getByRole('button', { name: 'Télécharger le bon' }));
  await waitFor(() => expect(giftVouchersApi.get).toHaveBeenCalledWith(1));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(fresh));
});

test('a print reads the voucher again once the download resolved', async () => {
  const fresh = detail();
  giftVouchersApi.voucherPrintLayout.mockResolvedValue({ pages: [] });
  giftVouchersApi.downloadVoucherPrint.mockResolvedValue(undefined);
  giftVouchersApi.get.mockResolvedValue(fresh);
  const onChange = vi.fn();
  renderWithShell(<GiftVoucherDetail voucher={detail()} onChange={onChange} />);
  await userEvent.click(screen.getByRole('button', { name: /Imprimer/ }));
  await userEvent.click(await screen.findByRole('button', { name: /^(Imprimer|Télécharger|Générer)/, hidden: false }));
  await waitFor(() => expect(giftVouchersApi.downloadVoucherPrint).toHaveBeenCalled());
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(fresh));
});
