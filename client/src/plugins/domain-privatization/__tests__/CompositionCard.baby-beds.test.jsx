// specs/reservations/multi-property-stays.md rule 32 — the « Lits bébé » counter on a property tile: shown only where the server says a counter belongs (`tile.cots`),
// the number typed goes into the draft row (`babyBeds`) and so into every quote and save, the refusal speaks under the counter, the note of a lowered number shows
// until the next typing, « Répartir automatiquement » asks the server to reset the cots.
import React, { useCallback, useState } from 'react';
import {
  render, screen, waitFor, within, fireEvent,
} from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../api', () => ({
  default: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() },
}));

import api from '../../../api';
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
  api.previewPrivatizationQuote.mockResolvedValue(answer());
  api.proposePrivatizationPlacement.mockResolvedValue({ placed: [] });
});

const tileOf = (name) => screen.getAllByTestId('privatization-property-tile').find((t) => within(t).queryByText(name));
const ready = () => screen.findByText('7 / 10 personnes · 2 / 2 bébés');

test('rule 32 — the counter shows on the tile the server gave cots to, with its helper, and not on the others', async () => {
  render(<Harness />);
  await ready();
  const granja = tileOf('La Granja');
  expect(within(granja).getByLabelText('Lits bébé')).toHaveValue('2');
  expect(within(granja).getByText('Un par bébé · 5,00 € / lit')).toBeInTheDocument();
  expect(within(tileOf('Estiva')).queryByLabelText('Lits bébé')).toBeNull();
});

test('rule 32 — the helper tells when nobody under 2 is there, and when the number was typed', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer(cots({ value: 0, max: 1, helper: 'Aucun bébé ici · 5,00 € / lit' })));
  const { unmount } = render(<Harness />);
  await ready();
  expect(within(tileOf('La Granja')).getByText('Aucun bébé ici · 5,00 € / lit')).toBeInTheDocument();
  unmount();
  resetPreview();
  api.previewPrivatizationQuote.mockResolvedValue(answer(cots({ value: 1, typed: true, helper: '5,00 € / lit · tapé à la main' })));
  render(<Harness />);
  await ready();
  expect(within(tileOf('La Granja')).getByText('5,00 € / lit · tapé à la main')).toBeInTheDocument();
});

test('rule 32 — typing a number puts it in the draft row and asks the server again', async () => {
  render(<Harness />);
  await ready();
  const input = within(tileOf('La Granja')).getByLabelText('Lits bébé');
  fireEvent.change(input, { target: { value: '1' } });
  fireEvent.blur(input);
  await waitFor(() => expect(seen.drafts[ID].properties[0].babyBeds).toBe(1));
  expect(seen.drafts[ID].properties[1].babyBeds).toBeUndefined();
  await waitFor(() => expect(api.previewPrivatizationQuote.mock.calls.at(-1)[0].properties[0].babyBeds).toBe(1));
});

test('rule 32 — the server\'s refusal shows under the counter, in its words, and not at the foot of the tile', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer(cots({ value: 3, typed: true }), {
    refusals: [{ field: 'properties.1.babyBeds', code: 'OVER_CAPACITY', message: '2 au plus : 2 lits bébé dans ce logement.' }],
  }));
  render(<Harness />);
  await ready();
  const granja = tileOf('La Granja');
  expect(within(granja).getByText('2 au plus : 2 lits bébé dans ce logement.')).toBeInTheDocument();
  expect(within(granja).getByLabelText('Lits bébé')).toHaveAttribute('aria-invalid', 'true');
  expect(within(granja).queryByRole('alert')).toBeNull();
});

test('rule 32 — a placement answer that lowered a typed number puts it in the draft and says why, until the next typing', async () => {
  api.proposePrivatizationPlacement.mockResolvedValue({
    placed: [
      { propertyId: 1, occupied: true, adults: 6, children: 1, babies: 2, babyBeds: 1, babyBedsNote: 'Ramené à 1 : 1 bébé + 0 enfant ici.' },
      { propertyId: 2, occupied: true, adults: 2, children: 0, babies: 0, babyBeds: null },
    ],
  });
  render(<Harness />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: 'Répartir automatiquement' }));
  expect(await screen.findByText('Ramené à 1 : 1 bébé + 0 enfant ici.')).toBeInTheDocument();
  expect(seen.drafts[ID].properties[0].babyBeds).toBe(1);
  const input = within(tileOf('La Granja')).getByLabelText('Lits bébé');
  fireEvent.change(input, { target: { value: '2' } });
  fireEvent.blur(input);
  await waitFor(() => expect(screen.queryByText('Ramené à 1 : 1 bébé + 0 enfant ici.')).toBeNull());
});

test('rule 32 — « Répartir automatiquement » asks the server to put the cots back to one per baby', async () => {
  render(<Harness />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: 'Répartir automatiquement' }));
  await waitFor(() => expect(api.proposePrivatizationPlacement).toHaveBeenCalled());
  expect(api.proposePrivatizationPlacement.mock.calls.at(-1)[0].resetBabyBeds).toBe(true);
});

test('rule 32 — letting a property go back to « Bloqué seulement » drops its typed cots from the draft', async () => {
  render(<Harness />);
  await ready();
  const input = within(tileOf('La Granja')).getByLabelText('Lits bébé');
  fireEvent.change(input, { target: { value: '1' } });
  fireEvent.blur(input);
  await waitFor(() => expect(seen.drafts[ID].properties[0].babyBeds).toBe(1));
  fireEvent.click(within(tileOf('La Granja')).getByRole('switch'));
  await waitFor(() => expect(seen.drafts[ID].properties[0]).toMatchObject({ occupied: false, babyBeds: null }));
});
