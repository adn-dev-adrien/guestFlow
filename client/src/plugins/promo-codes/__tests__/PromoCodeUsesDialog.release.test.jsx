// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 2 — « Libérer » on a held use only, behind a confirmation naming the sale; the list is read again after.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import promoCodesApi from '../promoCodesApi';
import PromoCodeUsesDialog from '../PromoCodeUsesDialog';
import { matchMediaStub, renderWithShell } from './promoCodesFixtures';

vi.mock('../promoCodesApi', () => ({ default: { uses: vi.fn(), releaseUse: vi.fn() } }));

const use = (over = {}) => ({
  id: 5, at: '2026-12-16T10:00:00.000Z', kind: 'lodging', ref: 'lodging:42', state: 'held', discountCents: 2000, subject: { label: 'Devis D-2026-0042', clientName: 'Jean Dupont' }, ...over, // date-literal-ok: a payload the mocked server answers; the screen only shows it
});

beforeEach(() => {
  vi.clearAllMocks();
  matchMediaStub();
});

test('a held use is released after a confirmation, and the list is read again, the page told', async () => {
  const onReleased = vi.fn();
  promoCodesApi.uses.mockResolvedValueOnce({ uses: [use()] }).mockResolvedValueOnce({ uses: [use({ state: 'released' })] });
  promoCodesApi.releaseUse.mockResolvedValue({ success: true });
  renderWithShell(<PromoCodeUsesDialog open code={{ id: 1, code: 'NOEL25' }} onClose={vi.fn()} onReleased={onReleased} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Libérer' }));
  expect(screen.getByText(/Devis D-2026-0042, pas encore payée/)).toBeInTheDocument();
  expect(promoCodesApi.releaseUse).not.toHaveBeenCalled();
  await userEvent.click(screen.getAllByRole('button', { name: 'Libérer' }).pop());
  await waitFor(() => expect(promoCodesApi.releaseUse).toHaveBeenCalledWith(1, 5));
  await waitFor(() => expect(promoCodesApi.uses).toHaveBeenCalledTimes(2));
  expect(onReleased).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Libérer' })).not.toBeInTheDocument());
});

test('a confirmed or released use has no « Libérer »', async () => {
  promoCodesApi.uses.mockResolvedValue({ uses: [use({ state: 'confirmed' }), use({ id: 6, state: 'released' })] });
  renderWithShell(<PromoCodeUsesDialog open code={{ id: 1, code: 'NOEL25' }} onClose={vi.fn()} onReleased={vi.fn()} />);
  await screen.findAllByText('Devis D-2026-0042');
  expect(screen.queryByRole('button', { name: 'Libérer' })).not.toBeInTheDocument();
});
