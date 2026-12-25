// specs/clients/client-purchases-and-merge.md rule 4 — a voucher opened from a client sheet carries `?from=`: the bar's back button returns there, and closing the voucher keeps `?from=`.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import GiftVouchersPage from '../GiftVouchersPage';
import { detail, renderWithShell, summary } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({ default: { list: vi.fn(), get: vi.fn() } }));

const FROM = encodeURIComponent('/clients?clientId=42');

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
  giftVouchersApi.list.mockResolvedValue({ items: [summary()], outstandingCents: 15000 });
  giftVouchersApi.get.mockResolvedValue(detail());
});

test('« Retour » goes back to the page named by ?from=', async () => {
  renderWithShell(<GiftVouchersPage />, { route: `/bons-cadeaux?bon=1&from=${FROM}`, path: '/bons-cadeaux' });
  // The open voucher is a modal on a phone, which hides the bar from the accessibility tree; the bar's « Retour » is the first in the page.
  await userEvent.click((await screen.findAllByRole('button', { name: 'Retour', hidden: true }))[0]);
  expect(await screen.findByTestId('elsewhere')).toBeInTheDocument();
});

test('without ?from= there is no back button, and a foreign ?from= is ignored', async () => {
  renderWithShell(<GiftVouchersPage />, { route: '/bons-cadeaux?from=https%3A%2F%2Fevil.test' });
  await screen.findByText('BC-2026-0001');
  expect(screen.queryByRole('button', { name: 'Retour' })).not.toBeInTheDocument();
});

test('closing the open voucher keeps ?from=, so « Retour » still returns to the client', async () => {
  giftVouchersApi.list.mockResolvedValue({ items: [summary(), summary({ id: 2, number: 'BC-2026-0002' })], outstandingCents: 15000 });
  renderWithShell(<GiftVouchersPage />, { route: `/bons-cadeaux?bon=1&from=${FROM}`, path: '/bons-cadeaux' });
  await userEvent.click(await screen.findByText('BC-2026-0002'));
  // The open voucher is a modal on a phone, which hides the bar from the accessibility tree; the bar's « Retour » is the first in the page.
  await userEvent.click((await screen.findAllByRole('button', { name: 'Retour', hidden: true }))[0]);
  expect(await screen.findByTestId('elsewhere')).toBeInTheDocument();
});
