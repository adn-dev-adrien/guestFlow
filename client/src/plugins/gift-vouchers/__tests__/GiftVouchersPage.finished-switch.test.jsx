// specs/gift-vouchers/gift-voucher-delete-and-hide-finished.md rules 10-13, 15, 16 — the finished vouchers are hidden by default; « Afficher les terminés (n) » shows them, n comes from the
// server, the switch is off at each opening, hidden when a state is chosen, and the empty state says « Aucun bon en cours. » when everything left is finished.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import GiftVouchersPage from '../GiftVouchersPage';
import { detail, renderWithShell, summary } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: { list: vi.fn(), get: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
});

const answer = (over = {}) => ({
  items: [summary()], outstandingCents: 15000, finishedCount: 2, paymentMethods: [], campaigns: [], ...over,
});
const switchOf = () => screen.getByRole('switch', { name: /Afficher les terminés/ });

test('the switch is off at opening, shows the count the server gives, and turning it on asks for the finished vouchers', async () => {
  giftVouchersApi.list.mockResolvedValueOnce(answer()).mockResolvedValue(answer({
    items: [summary(), summary({ id: 2, number: 'BC-2026-0002', state: 'expired' })],
  }));
  renderWithShell(<GiftVouchersPage />);
  await screen.findByText('BC-2026-0001');
  expect(switchOf()).not.toBeChecked();
  expect(screen.getByLabelText('Afficher les terminés (2)')).toBeInTheDocument();
  expect(giftVouchersApi.list).toHaveBeenCalledWith({
    q: '', state: '', campaignId: '', kind: '',
  });
  await userEvent.click(switchOf());
  await waitFor(() => expect(giftVouchersApi.list).toHaveBeenLastCalledWith({
    q: '', state: '', campaignId: '', kind: '', finished: true,
  }));
  expect(await screen.findByText('BC-2026-0002')).toBeInTheDocument();
});

test('no finished voucher: the switch reads (0) and is disabled', async () => {
  giftVouchersApi.list.mockResolvedValue(answer({ finishedCount: 0 }));
  renderWithShell(<GiftVouchersPage />);
  await screen.findByText('BC-2026-0001');
  expect(screen.getByLabelText('Afficher les terminés (0)')).toBeDisabled();
});

test('choosing a state hides the switch and the finished flag is not sent', async () => {
  giftVouchersApi.list.mockResolvedValue(answer());
  renderWithShell(<GiftVouchersPage />);
  await screen.findByText('BC-2026-0001');
  await userEvent.click(switchOf());
  await userEvent.click(screen.getByRole('combobox', { name: 'État' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Expirés' }));
  await waitFor(() => expect(giftVouchersApi.list).toHaveBeenLastCalledWith({
    q: '', state: 'expired', campaignId: '', kind: '',
  }));
  expect(screen.queryByRole('switch', { name: /Afficher les terminés/ })).not.toBeInTheDocument();
});

test('every voucher finished and the switch off: « Aucun bon en cours. » with the switch still there; no voucher at all keeps « Aucun bon cadeau »', async () => {
  giftVouchersApi.list.mockResolvedValue(answer({ items: [], outstandingCents: 0, finishedCount: 3 }));
  const first = renderWithShell(<GiftVouchersPage />);
  expect(await screen.findByText('Aucun bon en cours.')).toBeInTheDocument();
  expect(switchOf()).toBeInTheDocument();
  first.unmount();
  giftVouchersApi.list.mockResolvedValue(answer({ items: [], outstandingCents: 0, finishedCount: 0 }));
  renderWithShell(<GiftVouchersPage />);
  expect(await screen.findByText('Aucun bon cadeau pour le moment.')).toBeInTheDocument();
});

test('rule 13: a link to a finished voucher opens its detail although the list hides it', async () => {
  giftVouchersApi.list.mockResolvedValue(answer());
  giftVouchersApi.get.mockResolvedValue(detail({
    id: 7, number: 'BC-2026-0007', state: 'cancelled', canCancel: false, canDelete: false, deleteHint: null,
  }));
  renderWithShell(<GiftVouchersPage />, { route: '/?bon=7' });
  expect(await screen.findByTestId('voucher-detail')).toHaveTextContent('BC-2026-0007');
  expect(giftVouchersApi.get).toHaveBeenCalledWith(7);
  expect(screen.queryByRole('cell', { name: 'BC-2026-0007' })).not.toBeInTheDocument();
});

test('rule 15: a search matching only hidden finished vouchers says nothing matches, not « Aucun bon en cours. »', async () => {
  giftVouchersApi.list.mockResolvedValueOnce(answer()).mockResolvedValue(answer({ items: [], finishedCount: 1 }));
  renderWithShell(<GiftVouchersPage />);
  await screen.findByText('BC-2026-0001');
  await userEvent.type(screen.getByLabelText('Numéro, e-mail ou nom'), 'BC-2026-0009');
  expect(await screen.findByText('Aucun bon ne correspond à la recherche.')).toBeInTheDocument();
  expect(screen.queryByText('Aucun bon en cours.')).not.toBeInTheDocument();
});

test('rule 16: a link to a deleted voucher closes the panel instead of offering a retry that cannot succeed', async () => {
  giftVouchersApi.list.mockResolvedValue(answer());
  giftVouchersApi.get.mockRejectedValue(Object.assign(new Error('Bon introuvable.'), { code: 'VOUCHER_NOT_FOUND' }));
  renderWithShell(<GiftVouchersPage />, { route: '/?bon=9' });
  await screen.findByText('BC-2026-0001');
  await waitFor(() => expect(giftVouchersApi.get).toHaveBeenCalledWith(9));
  await waitFor(() => expect(screen.queryByTestId('voucher-detail')).not.toBeInTheDocument());
  expect(screen.queryByText('Le bon n’a pas pu être chargé.')).not.toBeInTheDocument();
});
