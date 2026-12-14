// specs/reservations/multi-property-stays.md rule 32 and composed-stay-shared-options rules 16, 21 — the baby beds typed per property: the counter lives in the property's
// card, not on the tile; the number typed rides the draft row (`babyBeds`) and re-places the party, a lowered number's note is written on the row, « Répartir automatiquement »
// asks the server to reset the beds.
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

const tileOf = (name) => screen.getAllByTestId('privatization-property-tile').find((t) => within(t).queryByText(name));
const ready = () => screen.findByText('7 / 10 personnes · 2 / 2 bébés');
const patchRow = (index, patch) => act(() => { seen.setDraft((prev) => ({ ...prev, properties: prev.properties.map((row, i) => (i === index ? { ...row, ...patch } : row)) })); });

test('rule 16 — no « Lits bébé » counter on a property tile any more', async () => {
  render(<Harness />);
  await ready();
  expect(within(tileOf('La Granja')).queryByLabelText('Lits bébé')).toBeNull();
  expect(screen.queryByLabelText('Lits bébé')).toBeNull();
});

test('rules 16, 21 — a number typed in the property\'s card (a draft row) re-places the party and reaches every quote', async () => {
  render(<Harness />);
  await ready();
  patchRow(0, { babyBeds: 1 });
  await waitFor(() => expect(pricingApi.previewPrivatizationQuote.mock.calls.at(-1)[0].properties[0].babyBeds).toBe(1));
  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalledTimes(1));
  expect(pricingApi.proposePrivatizationPlacement.mock.calls[0][0].properties[0].babyBeds).toBe(1);
  expect(seen.drafts[ID].properties[1].babyBeds).toBeUndefined();
});

test('rule 32 — the server\'s refusal of a number speaks at the foot of the tile', async () => {
  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer(cots({ value: 3, typed: true }), {
    refusals: [{ field: 'properties.1.babyBeds', code: 'OVER_CAPACITY', message: '2 au plus : 2 lits bébé dans ce logement.' }],
  }));
  render(<Harness />);
  await ready();
  expect(within(tileOf('La Granja')).getByRole('alert')).toHaveTextContent('2 au plus : 2 lits bébé dans ce logement.');
});

test('rule 32 — a placement answer that lowered a typed number puts it, and its note, on the draft row', async () => {
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({
    placed: [
      { propertyId: 1, occupied: true, adults: 6, children: 1, babies: 2, babyBeds: 1, babyBedsNote: 'Ramené à 1 : 1 bébé + 0 enfant ici.' },
      { propertyId: 2, occupied: true, adults: 2, children: 0, babies: 0, babyBeds: null },
    ],
  });
  render(<Harness />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: 'Répartir automatiquement' }));
  await waitFor(() => expect(seen.drafts[ID].properties[0].babyBeds).toBe(1));
  expect(seen.drafts[ID].properties[0].babyBedsNote).toBe('Ramené à 1 : 1 bébé + 0 enfant ici.');
  expect(seen.drafts[ID].properties[1].babyBedsNote).toBeNull();
});

test('rules 13, 21, 32 — « Répartir automatiquement » asks the server to put the beds back, and clears the typed doubles and singles', async () => {
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, occupied: true, adults: 6, children: 1, babies: 2, babyBeds: null }, { propertyId: 2, occupied: true, adults: 2, children: 0, babies: 0, babyBeds: null }],
  });
  render(<Harness />);
  await ready();
  patchRow(0, { doubleBeds: 2, singleBeds: 1 });
  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Répartir automatiquement' }));
  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalledTimes(2));
  expect(pricingApi.proposePrivatizationPlacement.mock.calls.at(-1)[0].resetBeds).toBe(true);
  await waitFor(() => expect(seen.drafts[ID].properties[0]).toMatchObject({ doubleBeds: null, singleBeds: null, babyBeds: null }));
});

test('rule 32 — letting a property go back to « Bloqué seulement » drops its typed beds from the draft', async () => {
  render(<Harness />);
  await ready();
  patchRow(0, { babyBeds: 1, doubleBeds: 1 });
  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalledTimes(1));
  fireEvent.click(within(tileOf('La Granja')).getByRole('switch'));
  await waitFor(() => expect(seen.drafts[ID].properties[0]).toMatchObject({ occupied: false, babyBeds: null, doubleBeds: null }));
});
