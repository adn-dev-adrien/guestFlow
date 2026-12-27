// specs/platforms/grouped-platform-listings.md rule 23 — the composition preview is asked with the fiche's channel and statement: the server prices the properties'
// shares of the pinned rent, the card prints what it answers.
import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../services/pricingApi', () => ({ pricingApi: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() } }));

import { pricingApi } from '../../../services/pricingApi';
import CompositionCard from '../CompositionCard';
import { resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const PROPERTIES = [{ id: 1, name: 'Granja', maxGuests: 6, maxBabies: 1 }, { id: 2, name: 'Estiva', maxGuests: 4, maxBabies: 1 }];
const DRAFT = {
  plugin: ID,
  properties: [{ propertyId: 1, occupied: true, adults: 4, children: 0, babies: 0 }, { propertyId: 2, occupied: true, adults: 2, children: 0, babies: 0 }],
  extraBeds: [],
};

const renderCard = (form) => render(
  <ThemeProvider theme={theme}>
    <CompositionCard
      form={{ startDate: '2027-06-25', endDate: '2027-06-27', adults: 6, children: 0, babies: 0, ...form }} // date-literal-ok: dates only travel to the mocked API
      updateForm={() => {}}
      pluginDrafts={{ [ID]: DRAFT }}
      setPluginDraft={() => {}}
      properties={PROPERTIES}
      placementAnchorId="placement-anchor"
    />
  </ThemeProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  resetPreview();
  pricingApi.previewPrivatizationQuote.mockResolvedValue({ lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [], placement: {}, summary: { ok: true, text: '6 personnes' }, tiles: { properties: [], extraBeds: [] } });
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({ placed: [] });
});

test('rule 23 — the preview carries the fiche\'s channel and the platform amount it was typed with', async () => {
  renderCard({ platform: 'Booking', platformGrossAmount: '460' });
  await waitFor(() => expect(pricingApi.previewPrivatizationQuote).toHaveBeenCalled());
  expect(pricingApi.previewPrivatizationQuote.mock.calls[0][0]).toMatchObject({ platform: 'Booking', platformGrossAmount: '460' });
});

test('rule 23 — a direct fiche asks as direct, with no amount', async () => {
  renderCard({});
  await waitFor(() => expect(pricingApi.previewPrivatizationQuote).toHaveBeenCalled());
  expect(pricingApi.previewPrivatizationQuote.mock.calls[0][0]).toMatchObject({ platform: 'direct', platformGrossAmount: '' });
});
