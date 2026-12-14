// specs/reservations/multi-property-stays.md rule 33 — typing a bed number never moves the page: while the party is being re-placed for the beds
// typed, the preview is not asked for the draft in between (new beds, old placement), whose refusal of that instant would appear above the
// counters and then vanish. One preview is asked, for the placed draft.
import React, { useCallback, useState } from 'react';
import {
  render, screen, waitFor, within, fireEvent, act,
} from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../services/pricingApi', () => ({ pricingApi: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() } }));

import { pricingApi } from '../../../services/pricingApi';
import CompositionCard from '../CompositionCard';
import { resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const PROPERTIES = [{ id: 1, name: 'La Granja', maxGuests: 10 }, { id: 2, name: 'Estiva', maxGuests: 4 }];
const DRAFT = {
  plugin: ID,
  mode: 'privatization',
  occupiedAuto: false,
  properties: [
    { propertyId: 1, occupied: true, adults: 6, children: 1, babies: 2 },
    { propertyId: 2, occupied: true, adults: 2, children: 0, babies: 0 },
  ],
  extraBeds: [],
};
const cots = (over) => ({
  value: 2, max: 2, typed: false, price: 5, helper: 'Un par bébé · 5,00 € / lit', ...over,
});
const tile = (over) => ({
  babyBeds: 2, babiesTaken: 2, doubleBeds: 4, singleBeds: 5, inventoryText: '4 doubles · 5 simples · 2 lits bébé', takenBy: null, ...over,
});
const tilesOf = (granjaCots, estivaCots = null) => ({
  properties: [
    tile({
      propertyId: 1, name: 'La Granja', occupied: true, beds: 10, taken: 7, capacityText: '7 / 10 personnes · 2 / 2 bébés', cots: granjaCots,
    }),
    tile({
      propertyId: 2, name: 'Estiva', occupied: true, beds: 4, taken: 2, capacityText: '2 / 4 personnes', inventoryText: '1 double · 2 simples', cots: estivaCots,
    }),
  ],
  extraBeds: [],
});
const answer = (granjaCots = cots(), over = {}) => ({
  mode: 'privatization',
  lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [],
  placement: { adults: { party: 8, placed: 8, gapText: null }, children: { party: 1, placed: 1, gapText: null }, babies: { party: 2, placed: 2, gapText: null } },
  summary: { ok: true, text: '11 personnes, toutes couchées · 2 logements occupés' },
  suggestion: null,
  tiles: tilesOf(granjaCots),
  ...over,
});

const seen = { drafts: null };
function Harness() {
  const [drafts, setDrafts] = useState({ [ID]: DRAFT });
  // date-literal-ok: dates only travel to the mocked API, nothing compares them with today
  const [form, setForm] = useState({ startDate: '2027-05-15', endDate: '2027-05-18', adults: 8, children: 1, babies: 2 });
  const setPluginDraft = useCallback((id, value) => setDrafts((prev) => ({ ...prev, [id]: typeof value === 'function' ? value(prev[id]) : value })), []);
  seen.drafts = drafts;
  seen.setDraft = (value) => setPluginDraft(ID, value);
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
  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer());
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({ placed: [] });
});

const ready = () => screen.findByText('7 / 10 personnes · 2 / 2 bébés');
const patchRow = (index, patch) => act(() => { seen.setDraft((prev) => ({ ...prev, properties: prev.properties.map((row, i) => (i === index ? { ...row, ...patch } : row)) })); });

test('rule 33 — beds typed in a property: no preview for the draft in between, one for the placed draft', async () => {
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({
    placed: [
      { propertyId: 1, occupied: true, adults: 4, children: 1, babies: 2, babyBeds: null },
      { propertyId: 2, occupied: true, adults: 4, children: 0, babies: 0, babyBeds: null },
    ],
  });
  render(<Harness />);
  await ready();
  const before = pricingApi.previewPrivatizationQuote.mock.calls.length;
  patchRow(0, { doubleBeds: 2 });
  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(pricingApi.previewPrivatizationQuote.mock.calls.length).toBe(before + 1));
  const asked = pricingApi.previewPrivatizationQuote.mock.calls.at(-1)[0];
  expect(asked.properties[0]).toMatchObject({ doubleBeds: 2, adults: 4 });
  expect(asked.properties[1]).toMatchObject({ adults: 4 });
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  expect(pricingApi.previewPrivatizationQuote.mock.calls.length).toBe(before + 1);
});

test('rule 33 — the last answer stays on screen while the placement is on its way', async () => {
  let release;
  pricingApi.proposePrivatizationPlacement.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  render(<Harness />);
  await ready();
  patchRow(0, { doubleBeds: 2 });
  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalledTimes(1));
  expect(screen.getByText('7 / 10 personnes · 2 / 2 bébés')).toBeInTheDocument();
  await act(async () => { release({ placed: [] }); });
});
