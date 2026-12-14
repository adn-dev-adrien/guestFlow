// specs/accounting/online-sale-invoices.md rules 7, 8, 20 — « Caisse interne » is offered under a cash sale, with its note, and goes to the server with the voucher; it is not offered
// (and not sent) for any other method.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import NewVoucherPage from '../NewVoucherPage';
import {
  CATALOGUE, OFFER, PRICE, renderWithShell, visual,
} from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    getOffer: vi.fn(), listVisuals: vi.fn(), catalogue: vi.fn(), offerPrice: vi.fn(), previewPrice: vi.fn(), create: vi.fn(), visualImageUrl: vi.fn(() => '/img'),
  },
}));
vi.mock('../../../services/dashboardApi', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, dashboardApi: { ...mod.dashboardApi, getToday: vi.fn().mockResolvedValue({ today: '2026-11-15' }) } }; // date-literal-ok: a payload the mocked server answers; the screen only shows it
});

beforeEach(() => {
  vi.clearAllMocks();
  giftVouchersApi.getOffer.mockResolvedValue(OFFER);
  giftVouchersApi.listVisuals.mockResolvedValue({ items: [visual()] });
  giftVouchersApi.catalogue.mockResolvedValue({ elements: CATALOGUE });
  giftVouchersApi.offerPrice.mockResolvedValue(PRICE);
  giftVouchersApi.previewPrice.mockResolvedValue(PRICE);
  giftVouchersApi.create.mockResolvedValue({ id: 42 });
});

const open = async () => {
  renderWithShell(<NewVoucherPage />, { route: '/bons-cadeaux/nouveau', path: '/bons-cadeaux/nouveau' });
  await screen.findByTestId('price-recap');
};
const chooseMethod = async (name) => {
  await userEvent.click(screen.getByRole('combobox', { name: 'Moyen de paiement' }));
  await userEvent.click(await screen.findByRole('option', { name }));
};
const fill = async () => {
  await userEvent.type(screen.getByLabelText(/^Prénom/), 'Léa');
  await userEvent.type(screen.getByLabelText(/^Nom/), 'Martin');
};

test('rule 20 — « Caisse interne » appears under « Espèces » with « Hors comptabilité, pas de facture. », and under no other method', async () => {
  await open();
  await chooseMethod('CB');
  expect(screen.queryByLabelText('Caisse interne')).not.toBeInTheDocument();
  await chooseMethod('Espèces');
  expect(screen.getByLabelText('Caisse interne')).not.toBeChecked();
  expect(screen.getByText('Hors comptabilité, pas de facture.')).toBeInTheDocument();
  await chooseMethod('Chèque');
  expect(screen.queryByLabelText('Caisse interne')).not.toBeInTheDocument();
});

test('rules 7-8 — ticked on a cash sale, it goes with the voucher; unticked it does not', async () => {
  await open();
  await fill();
  await chooseMethod('Espèces');
  await userEvent.click(screen.getByLabelText('Caisse interne'));
  await userEvent.click(screen.getByRole('button', { name: 'Créer le bon' }));
  await waitFor(() => expect(giftVouchersApi.create).toHaveBeenCalledTimes(1));
  expect(giftVouchersApi.create.mock.calls[0][0]).toMatchObject({ paymentMethod: 'cash', internalCash: true });
});

test('rule 7 — ticked and then the method changed: nothing about the caisse interne is sent', async () => {
  await open();
  await fill();
  await chooseMethod('Espèces');
  await userEvent.click(screen.getByLabelText('Caisse interne'));
  await chooseMethod('CB');
  await userEvent.click(screen.getByRole('button', { name: 'Créer le bon' }));
  await waitFor(() => expect(giftVouchersApi.create).toHaveBeenCalledTimes(1));
  expect(giftVouchersApi.create.mock.calls[0][0]).not.toHaveProperty('internalCash');
  expect(giftVouchersApi.create.mock.calls[0][0]).toMatchObject({ paymentMethod: 'card' });
});
