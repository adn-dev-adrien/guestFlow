// specs/reservations/multi-property-stays.md rules 7, 8, 9 — the composition card in « Plusieurs logements » mode: one tile per property with an « Inclure »
// checkbox and the server's texts (capacity, bed inventory); a property taken over the dates is greyed, says « Pris par … » and cannot be ticked; a chosen
// property nobody sleeps in is refused on its own tile; nothing chosen reads « Choisir au moins un logement »; no extra bed in multi.
import React, { useCallback, useState } from 'react';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../services/pricingApi', () => ({ pricingApi: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() } }));

import { pricingApi } from '../../../services/pricingApi';
import CompositionCard from '../CompositionCard';
import { resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const PROPERTIES = [
  { id: 1, name: 'La Granja', maxGuests: 10 },
  { id: 2, name: 'Aventura Lodge', maxGuests: 5 },
  { id: 3, name: 'Estiva', maxGuests: 4 },
];
const MULTI = {
  plugin: ID,
  mode: 'multi',
  occupiedAuto: false,
  properties: [
    { propertyId: 1, occupied: true, adults: 5, children: 1, babies: 0 },
    { propertyId: 2, occupied: true, adults: 0, children: 0, babies: 0 },
    { propertyId: 3, occupied: false, adults: 0, children: 0, babies: 0 },
  ],
  extraBeds: [],
};
const tile = (over) => ({
  babyBeds: 2, babiesTaken: 0, doubleBeds: 4, singleBeds: 5, inventoryText: '4 doubles · 5 simples · 2 lits bébé', takenBy: null, ...over,
});
const TILES = {
  properties: [
    tile({ propertyId: 1, name: 'La Granja', occupied: true, beds: 10, taken: 6, capacityText: '6 / 10 personnes · 0 / 2 bébés' }),
    tile({ propertyId: 2, name: 'Aventura Lodge', occupied: true, beds: 5, taken: 0, capacityText: '0 / 5 personnes · 0 / 1 bébé', inventoryText: '1 double · 3 simples · 1 lit bébé' }),
    tile({
      propertyId: 3, name: 'Estiva', occupied: false, beds: 4, taken: 0, capacityText: 'Non choisi', inventoryText: '1 double · 2 simples · 1 lit bébé',
      takenBy: { label: 'Martin', startDate: '2027-05-14', endDate: '2027-05-17' }, // date-literal-ok: a date shown or shifted, nothing compares it with today
    }),
  ],
  extraBeds: [],
};
const answer = (over = {}) => ({
  mode: 'multi',
  lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [],
  placement: { adults: { party: 5, placed: 5, gapText: null }, children: { party: 1, placed: 1, gapText: null }, babies: { party: 0, placed: 0, gapText: null } },
  summary: { ok: true, text: '6 personnes, toutes couchées · 2 logements choisis' },
  suggestion: null,
  tiles: TILES,
  ...over,
});

const seen = { drafts: null };
function Harness({ initialDraft = MULTI, compositionRequest = null }) {
  const [drafts, setDrafts] = useState(initialDraft ? { [ID]: initialDraft } : {});
  // date-literal-ok: dates only travel to the mocked API, nothing compares them with today
  const [form, setForm] = useState({ startDate: '2027-05-15', endDate: '2027-05-18', adults: 5, children: 1, babies: 0 });
  const setPluginDraft = useCallback((id, value) => setDrafts((prev) => ({ ...prev, [id]: typeof value === 'function' ? value(prev[id]) : value })), []);
  seen.drafts = drafts;
  return (
    <ThemeProvider theme={theme}>
      <CompositionCard
        form={form}
        updateForm={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
        pluginDrafts={drafts}
        setPluginDraft={setPluginDraft}
        properties={PROPERTIES}
        compositionRequest={compositionRequest}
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

// The tiles the server answered (the dateless fallback tiles carry the name only).
const answered = () => screen.findByText('6 / 10 personnes · 0 / 2 bébés');
const tileOf = (name) => screen.getAllByTestId('privatization-property-tile').find((t) => within(t).queryByText(name));

test('rule 7 — every property is a tile with an « Inclure » checkbox, the server\'s capacity and bed inventory; no drawn bed, no extra bed', async () => {
  render(<Harness />);
  await answered();
  expect(screen.getAllByTestId('privatization-property-tile')).toHaveLength(3);
  const granja = tileOf('La Granja');
  expect(within(granja).getByText('6 / 10 personnes · 0 / 2 bébés')).toBeInTheDocument();
  expect(within(granja).getByText('4 doubles · 5 simples · 2 lits bébé')).toBeInTheDocument();
  expect(within(granja).getByRole('checkbox', { name: 'Inclure' })).toBeChecked();
  expect(screen.queryByRole('button', { name: 'Ajouter un couchage' })).toBeNull();
  expect(screen.queryByTestId('extra-bed-tile')).toBeNull();
  expect(pricingApi.previewPrivatizationQuote.mock.calls[0][0].mode).toBe('multi');
});

test('rule 7 — a property taken over the dates is greyed with « Pris par … du … au … » and its checkbox is disabled', async () => {
  render(<Harness />);
  await answered();
  const estiva = tileOf('Estiva');
  expect(estiva).toHaveAttribute('data-taken', 'true');
  expect(within(estiva).getByText('Pris par Martin du 14 au 17 mai')).toBeInTheDocument();
  expect(within(estiva).getByRole('checkbox', { name: 'Inclure' })).toBeDisabled();
});

test('rule 8 — a chosen property nobody sleeps in is refused on its tile, in the server\'s words', async () => {
  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer({
    refusals: [{ field: 'properties.2', code: 'EMPTY_PROPERTY', message: 'Aventura Lodge : personne n’y dort' }],
    summary: { ok: false, text: 'Aventura Lodge : personne n’y dort' },
  }));
  render(<Harness />);
  await answered();
  expect(within(tileOf('Aventura Lodge')).getByRole('alert')).toHaveTextContent('Aventura Lodge : personne n’y dort');
  expect(within(tileOf('La Granja')).queryByRole('alert')).toBeNull();
});

test('rule 7 — nothing chosen: the server\'s « Choisir au moins un logement » shows above the tiles', async () => {
  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer({
    refusals: [{ field: 'properties', code: 'NONE_CHOSEN', message: 'Choisir au moins un logement' }],
  }));
  render(<Harness initialDraft={{ ...MULTI, properties: MULTI.properties.map((row) => ({ ...row, occupied: false, adults: 0, children: 0 })) }} />);
  expect(await screen.findByText('Choisir au moins un logement')).toBeInTheDocument();
});

test('rule 7 — ticking a property hands the set to the operator and asks the server to place the party again, in multi', async () => {
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, occupied: true, adults: 4, children: 0, babies: 0 }, { propertyId: 2, occupied: true, adults: 1, children: 1, babies: 0 }, { propertyId: 3, occupied: false, adults: 0, children: 0, babies: 0 }],
  });
  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer({
    tiles: { ...TILES, properties: TILES.properties.map((t) => (t.propertyId === 3 ? { ...t, takenBy: null } : t)) },
  }));
  render(<Harness initialDraft={{ ...MULTI, properties: MULTI.properties.map((row) => (row.propertyId === 2 ? { ...row, occupied: false } : row)) }} />);
  await answered();

  fireEvent.click(within(tileOf('Aventura Lodge')).getByRole('checkbox', { name: 'Inclure' }));

  expect(seen.drafts[ID].properties[1].occupied).toBe(true);
  expect(seen.drafts[ID].occupiedAuto).toBe(false);
  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalledWith(expect.objectContaining({ mode: 'multi', occupiedFixed: true, extraBeds: [] })), { timeout: 3000 });
  await waitFor(() => expect(seen.drafts[ID].properties[1]).toMatchObject({ adults: 1, children: 1 }));
});

test('rule 1 — choosing « Plusieurs logements » starts a multi draft with the largest property chosen, the others left out', async () => {
  render(<Harness initialDraft={null} compositionRequest={{ plugin: ID, mode: 'multi', seq: 1 }} />);
  await waitFor(() => expect(seen.drafts[ID]).toBeTruthy());
  expect(seen.drafts[ID]).toMatchObject({ plugin: ID, mode: 'multi', occupiedAuto: false });
  expect(seen.drafts[ID].properties.map((row) => [row.propertyId, row.occupied])).toEqual([[1, true], [2, false], [3, false]]);
});
