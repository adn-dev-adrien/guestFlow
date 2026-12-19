// specs/settings/settings-fewer-fields.md rule 19 — a new lodging campaign starts with the stay VAT rate the server answers, never a fixed 10 %.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import CampaignEditor from '../CampaignEditor';
import { CATALOGUE, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    getCampaign: vi.fn(), getCampaignDefaults: vi.fn(), listVisuals: vi.fn(), catalogue: vi.fn(), previewPrice: vi.fn(), getProperties: vi.fn(), visualImageUrl: vi.fn(),
  },
}));

const openNew = () => renderWithShell(<CampaignEditor />, { route: '/bons-cadeaux/campagnes/nouvelle', path: '/bons-cadeaux/campagnes/:id' });

beforeEach(() => {
  vi.clearAllMocks();
  giftVouchersApi.listVisuals.mockResolvedValue({ items: [] });
  giftVouchersApi.catalogue.mockResolvedValue({ elements: CATALOGUE });
  giftVouchersApi.getProperties.mockResolvedValue([]);
});

async function vatOfNewLodgingCampaign() {
  openNew();
  await userEvent.click(await screen.findByLabelText('Type'));
  await userEvent.click(await screen.findByRole('option', { name: 'Montant libre (séjour)' }));
  return screen.getByLabelText('TVA des bons cadeaux');
}

test('a new lodging campaign starts with the stay rate in force', async () => {
  giftVouchersApi.getCampaignDefaults.mockResolvedValue({ vatRatePercent: 5.5 });
  expect(await vatOfNewLodgingCampaign()).toHaveValue('5,5');
});

test('without VAT the rate starts at 0', async () => {
  giftVouchersApi.getCampaignDefaults.mockResolvedValue({ vatRatePercent: 0 });
  expect(await vatOfNewLodgingCampaign()).toHaveValue('0');
});
