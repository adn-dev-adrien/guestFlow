// specs/resources/per-person-equipment.md rules 11-12 — a « Sur mesure » voucher is sold for a number of people too: « Personnes » (2 by default, up to the resource's maximum) appears
// only when the composition's resource has an equipment per person, and is sent with the composition's price preview.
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
const resources = { rows: [] };
vi.mock('../../../services/dashboardApi', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, dashboardApi: { ...mod.dashboardApi, getToday: vi.fn().mockResolvedValue({ today: '2026-11-15' }) } }; // date-literal-ok: a payload the mocked server answers; the screen only shows it
});
vi.mock('../../../services/catalogueApi', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, catalogueApi: { ...mod.catalogueApi, getResources: vi.fn(() => Promise.resolve(resources.rows)) } };
});
vi.mock('../CompositionEditor', () => ({
  default: ({ onChange }) => (
    <button type="button" onClick={() => onChange({ resourceId: 1, band: 'day', minutes: 120, options: [] })}>Composer</button>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  giftVouchersApi.getOffer.mockResolvedValue(OFFER);
  giftVouchersApi.listVisuals.mockResolvedValue({ items: [visual()] });
  giftVouchersApi.catalogue.mockResolvedValue({ elements: CATALOGUE });
  giftVouchersApi.offerPrice.mockResolvedValue(PRICE);
  giftVouchersApi.previewPrice.mockResolvedValue(PRICE);
});

const compose = async () => {
  renderWithShell(<NewVoucherPage />, { route: '/bons-cadeaux/nouveau', path: '/bons-cadeaux/nouveau' });
  await userEvent.click(await screen.findByRole('button', { name: 'Sur mesure' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Composer' }));
};
const lastPreview = () => giftVouchersApi.previewPrice.mock.calls[giftVouchersApi.previewPrice.mock.calls.length - 1][0];

test('rules 11, 12 — a resource with an equipment article asks « Personnes » (2) and sends it with the preview', async () => {
  resources.rows = [{ id: 1, equipmentArticleRef: 'option:7', sessionMaxPeople: 6 }];
  await compose();
  expect(await screen.findByLabelText('Personnes')).toHaveValue('2');
  await waitFor(() => expect(lastPreview()).toMatchObject({ people: 2 }));
  await userEvent.click(screen.getByRole('button', { name: 'Augmenter' }));
  await waitFor(() => expect(lastPreview()).toMatchObject({ people: 3 }));
});

test('rule 2 — a resource with no equipment article shows no party and sends none', async () => {
  resources.rows = [{ id: 1, equipmentArticleRef: null, sessionMaxPeople: 6 }];
  await compose();
  await waitFor(() => expect(giftVouchersApi.previewPrice).toHaveBeenCalled());
  expect(screen.queryByLabelText('Personnes')).not.toBeInTheDocument();
  expect(lastPreview()).not.toHaveProperty('people');
});
