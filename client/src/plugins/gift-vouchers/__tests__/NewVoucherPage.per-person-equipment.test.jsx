// specs/resources/per-person-equipment.md rules 11-12 — « Nouveau bon » sells a bath voucher for a number of people (2 by default, up to the server's maximum), only when the
// resource has an equipment per person; the party is sent with every price request and the order, and a refusal shows on the field.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import NewVoucherPage from '../NewVoucherPage';
import {
  CATALOGUE, OFFER, PAYMENT_METHODS, PRICE, renderWithShell, visual,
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

const withParty = (party) => ({ ...OFFER, campaigns: OFFER.campaigns.map((c, i) => (i === 0 ? { ...c, people: party } : c)) });
const lastPrice = () => giftVouchersApi.offerPrice.mock.calls[giftVouchersApi.offerPrice.mock.calls.length - 1][0];

beforeEach(() => {
  vi.clearAllMocks();
  giftVouchersApi.listVisuals.mockResolvedValue({ items: [visual()] });
  giftVouchersApi.catalogue.mockResolvedValue({ elements: CATALOGUE });
  giftVouchersApi.offerPrice.mockResolvedValue(PRICE);
  giftVouchersApi.previewPrice.mockResolvedValue(PRICE);
  giftVouchersApi.create.mockResolvedValue({ id: 42 });
});

const open = () => renderWithShell(<NewVoucherPage />, { route: '/bons-cadeaux/nouveau', path: '/bons-cadeaux/nouveau' });

test('rules 11, 12 — a campaign with a party field shows « Personnes » at 2 and sends it with the price request', async () => {
  giftVouchersApi.getOffer.mockResolvedValue(withParty({ max: 8 }));
  open();
  expect(await screen.findByLabelText('Personnes')).toHaveValue('2');
  await waitFor(() => expect(lastPrice()).toMatchObject({ slug: 'bain-jour', people: 2 }));
  await userEvent.click(screen.getAllByRole('button', { name: 'Augmenter' })[0]);
  await waitFor(() => expect(lastPrice()).toMatchObject({ people: 3 }));
});

test('rule 2 — a campaign without equipment shows no party and sends none', async () => {
  giftVouchersApi.getOffer.mockResolvedValue(withParty(null));
  open();
  await screen.findByTestId('price-recap');
  expect(screen.queryByLabelText('Personnes')).not.toBeInTheDocument();
  expect(lastPrice()).not.toHaveProperty('people');
});

test('rule 12 — the order carries the party, and a refused party is shown on its field', async () => {
  giftVouchersApi.getOffer.mockResolvedValue(withParty({ max: 8 }));
  open();
  await screen.findByLabelText('Personnes');
  await userEvent.type(screen.getByLabelText(/^Prénom/), 'Léa');
  await userEvent.type(screen.getByLabelText(/^Nom/), 'Martin');
  await userEvent.click(screen.getByRole('combobox', { name: 'Moyen de paiement' }));
  await userEvent.click(await screen.findByRole('option', { name: PAYMENT_METHODS[0].label }));
  giftVouchersApi.create.mockRejectedValueOnce(Object.assign(new Error('Nombre de personnes : de 1 à 8.'), { code: 'PEOPLE_INVALID' }));
  await userEvent.click(screen.getByRole('button', { name: 'Créer le bon' }));
  await waitFor(() => expect(giftVouchersApi.create).toHaveBeenCalledWith(expect.objectContaining({ people: 2 })));
  expect(await screen.findByText('Nombre de personnes : de 1 à 8.')).toBeInTheDocument();
});
