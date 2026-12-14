// specs/reservations/composed-stay-party-per-property.md rule 19 — a property holding children or babies and no adult shows the server's warning
// (`tile.helpers.minors`) under its counters; the card computes nothing.
import React, { useCallback, useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../services/pricingApi', () => ({ pricingApi: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() } }));

import { pricingApi } from '../../../services/pricingApi';
import CompositionCard from '../CompositionCard';
import { resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const PROPERTIES = [{ id: 1, name: 'Granja', maxGuests: 13, maxBabies: 3 }, { id: 2, name: 'Estiva', maxGuests: 5, maxBabies: 1 }];
const DRAFT = {
  plugin: ID,
  mode: 'privatization',
  byHand: true,
  properties: [
    { propertyId: 1, occupied: true, adults: 4, children: 0, babies: 0 },
    { propertyId: 2, occupied: true, adults: 0, children: 2, babies: 0 },
  ],
  extraBeds: [],
};
const tile = (propertyId, name, minors) => ({
  propertyId, name, occupied: true, beds: 5, taken: 2, babyBeds: 1, babiesTaken: 0, capacityText: '2 / 5 personnes',
  inventoryText: 'Couchages possibles : 2 doubles · 1 simple · 1 lit bébé', bounds: { adults: 5, children: 5, babies: 1 }, helpers: { people: null, babies: null, minors },
});

function Harness() {
  const [drafts, setDrafts] = useState({ [ID]: DRAFT });
  // date-literal-ok: dates only travel to the mocked API, nothing compares them with today
  const [form, setForm] = useState({ startDate: '2027-06-25', endDate: '2027-06-27', adults: 4, children: 2, babies: 0 });
  const setPluginDraft = useCallback((id, value) => setDrafts((prev) => ({ ...prev, [id]: typeof value === 'function' ? value(prev[id]) : value })), []);
  return (
    <ThemeProvider theme={theme}>
      <CompositionCard
        form={form}
        updateForm={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
        pluginDrafts={drafts}
        setPluginDraft={setPluginDraft}
        properties={PROPERTIES}
        placementAnchorId="placement-anchor"
      />
    </ThemeProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  resetPreview();
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({ placed: [] });
  pricingApi.previewPrivatizationQuote.mockResolvedValue({
    lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [], placement: {}, suggestion: null,
    summary: { ok: true, text: '6 personnes', remaining: { total: 0, adults: 0, children: 0, babies: 0, text: 'Tout le groupe est placé', tone: 'success' } },
    tiles: { properties: [tile(1, 'Granja', null), tile(2, 'Estiva', 'Enfants sans adulte')], extraBeds: [] },
  });
});

const tileOf = (name) => screen.getAllByTestId('privatization-property-tile').find((t) => within(t).queryByText(name));

test('rule 19 — the tile with children and no adult reads « Enfants sans adulte », the other one nothing', async () => {
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-tile');
  expect(within(tileOf('Estiva')).getByTestId('tile-minors-alone')).toHaveTextContent('Enfants sans adulte');
  expect(within(tileOf('Granja')).queryByTestId('tile-minors-alone')).toBeNull();
});
