// specs/reservations/composed-stay-party-per-property.md rules 2, 4-8, 11, 13 — the counters of a property's tile (adults, children, babies) bounded by the
// tile's beds, « Reste à placer » read from the server's summary, the draft flag set by a counter and cleared by « Répartir automatiquement ». Nothing is computed by the card.
import React, { useCallback, useState } from 'react';
import { render, screen, waitFor, within, fireEvent, act } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../services/pricingApi', () => ({ pricingApi: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() } }));

import { pricingApi } from '../../../services/pricingApi';
import CompositionCard from '../CompositionCard';
import { resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const PROPERTIES = [
  { id: 1, name: 'Granja', maxGuests: 6, maxBabies: 1 },
  { id: 2, name: 'Estiva', maxGuests: 4, maxBabies: 0 },
  { id: 3, name: 'Aventura', maxGuests: 4, maxBabies: 1 },
];
const DRAFT = {
  plugin: ID,
  properties: [
    { propertyId: 1, occupied: true, adults: 4, children: 2, babies: 1 },
    { propertyId: 2, occupied: true, adults: 0, children: 0, babies: 0 },
    { propertyId: 3, occupied: false, adults: 0, children: 0, babies: 0 },
  ],
  extraBeds: [],
};
const REMAINING_OK = { total: 0, adults: 0, children: 0, babies: 0, text: 'Tout le groupe est placé', tone: 'success' };
const TILES = {
  properties: [
    {
      propertyId: 1, name: 'Granja', occupied: true, beds: 6, taken: 6, babyBeds: 1, babiesTaken: 1, capacityText: '6 / 6 personnes · 1 / 1 bébé',
      inventoryText: 'Couchages possibles : 3 doubles · 0 simple · 1 lit bébé', bounds: { adults: 4, children: 2, babies: 1 }, helpers: { people: 'Plus de place ici', babies: 'Plus de lit bébé ici' },
    },
    {
      propertyId: 2, name: 'Estiva', occupied: true, beds: 4, taken: 0, babyBeds: 0, babiesTaken: 0, capacityText: '0 / 4 personnes',
      inventoryText: 'Couchages possibles : 2 doubles · 0 simple · 0 lit bébé', bounds: { adults: 4, children: 4, babies: 0 }, helpers: { people: null, babies: null },
    },
    { propertyId: 3, name: 'Aventura', occupied: false, beds: 4, taken: 0, babyBeds: 1, babiesTaken: 0, capacityText: 'Bloqué · personne, pas de ménage' },
  ],
  extraBeds: [],
};
const answer = (over = {}) => ({
  lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [],
  placement: {},
  summary: { ok: true, text: '7 personnes, toutes couchées · 2 logements occupés', remaining: REMAINING_OK },
  suggestion: null,
  tiles: TILES,
  ...over,
});

const seen = { drafts: null };
function Harness({
  initialDraft = DRAFT, compositionRequest = null, refusal = null, party = { adults: 4, children: 2, babies: 1 }, readOnly = false,
}) {
  const [drafts, setDrafts] = useState(initialDraft ? { [ID]: initialDraft } : {});
  // date-literal-ok: dates only travel to the mocked API, nothing compares them with today
  const [form, setForm] = useState({ startDate: '2027-06-25', endDate: '2027-06-27', ...party });
  const setPluginDraft = useCallback((id, value) => setDrafts((prev) => ({ ...prev, [id]: typeof value === 'function' ? value(prev[id]) : value })), []);
  seen.drafts = drafts;
  seen.setDraft = (value) => setPluginDraft(ID, value);
  seen.setForm = setForm;
  return (
    <ThemeProvider theme={theme}>
      <CompositionCard
        form={form}
        updateForm={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
        pluginDrafts={drafts}
        setPluginDraft={setPluginDraft}
        refusal={refusal}
        readOnly={readOnly}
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

beforeEach(() => {
  vi.clearAllMocks();
  resetPreview();
  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer());
  pricingApi.proposePrivatizationPlacement.mockResolvedValue({ placed: [] });
});

const tileOf = (name) => screen.getAllByTestId('privatization-property-tile').find((tile) => within(tile).queryByText(name));
const lastQuote = () => pricingApi.previewPrivatizationQuote.mock.calls[pricingApi.previewPrivatizationQuote.mock.calls.length - 1][0];

test('rule 2 — an occupied tile carries Adultes, Enfants and Bébés; a blocked one none; no Bébés on a property without baby beds', async () => {
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-tile');
  const granja = tileOf('Granja');
  ['Adultes', 'Enfants', 'Bébés'].forEach((label) => expect(within(granja).getByLabelText(`${label} · Granja`)).toBeInTheDocument());
  expect(within(granja).getByLabelText('Adultes · Granja')).toHaveValue('4');
  expect(within(tileOf('Estiva')).queryByLabelText('Bébés · Estiva')).toBeNull();
  expect(within(tileOf('Estiva')).getByLabelText('Adultes · Estiva')).toBeInTheDocument();
  expect(within(tileOf('Aventura')).queryByTestId('tile-counters')).toBeNull();
  expect(within(granja).getByText('Couchages possibles : 3 doubles · 0 simple · 1 lit bébé')).toBeInTheDocument();
});

test('rule 8 — at the property\'s beds the « + » is disabled and the tile says « Plus de place ici » / « Plus de lit bébé ici »', async () => {
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-tile');
  const granja = tileOf('Granja');
  expect(within(granja).getByText('Plus de place ici')).toBeInTheDocument();
  expect(within(granja).getByText('Plus de lit bébé ici')).toBeInTheDocument();
  const adults = within(granja).getByLabelText('Adultes · Granja').closest('.MuiTextField-root');
  expect(within(adults).getByRole('button', { name: 'Augmenter' })).toBeDisabled();
  const estiva = within(within(tileOf('Estiva')).getByLabelText('Adultes · Estiva').closest('.MuiTextField-root'));
  expect(estiva.getByRole('button', { name: 'Augmenter' })).not.toBeDisabled();
});

test('rule 7 — the first change of a counter puts the whole placement by hand, the other rows untouched, and the preview is asked with it', async () => {
  render(<Harness initialDraft={{ ...DRAFT, occupiedAuto: true }} />);
  await screen.findAllByTestId('privatization-property-tile');
  expect(seen.drafts[ID].byHand).toBeUndefined();
  const estiva = within(within(tileOf('Estiva')).getByLabelText('Adultes · Estiva').closest('.MuiTextField-root'));

  fireEvent.click(estiva.getByRole('button', { name: 'Augmenter' }));

  expect(seen.drafts[ID].byHand).toBe(true);
  expect(seen.drafts[ID].occupiedAuto).toBe(false);
  expect(seen.drafts[ID].properties.map((r) => [r.adults, r.children, r.babies])).toEqual([[4, 2, 1], [1, 0, 0], [0, 0, 0]]);
  await waitFor(() => expect(lastQuote().byHand).toBe(true));
  expect(pricingApi.proposePrivatizationPlacement).not.toHaveBeenCalled();
});

test('rule 9 — a party change after a hand split asks the placement with byHand, and the answer keeps the flag', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    render(<Harness initialDraft={{ ...DRAFT, byHand: true }} />);
    await screen.findAllByTestId('privatization-property-tile');
    pricingApi.proposePrivatizationPlacement.mockResolvedValue({ placed: [{ propertyId: 1, occupied: true, adults: 3, children: 2, babies: 1 }] });
    act(() => seen.setForm((prev) => ({ ...prev, adults: 5 })));
    await act(async () => { vi.advanceTimersByTime(400); });
    await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalled());
    expect(pricingApi.proposePrivatizationPlacement.mock.calls[0][0].byHand).toBe(true);
    await waitFor(() => expect(seen.drafts[ID].properties[0].adults).toBe(3));
    expect(seen.drafts[ID].byHand).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test('rule 11 — « Répartir automatiquement » clears the flag and asks the server to place the whole group', async () => {
  render(<Harness initialDraft={{ ...DRAFT, byHand: true }} />);
  await screen.findAllByTestId('privatization-property-tile');

  fireEvent.click(screen.getByRole('button', { name: 'Répartir automatiquement' }));

  await waitFor(() => expect(pricingApi.proposePrivatizationPlacement).toHaveBeenCalled());
  const asked = pricingApi.proposePrivatizationPlacement.mock.calls[0][0];
  expect(asked.byHand).toBeUndefined();
  expect(asked.resetBeds).toBe(true);
  await waitFor(() => expect(seen.drafts[ID].byHand).toBe(false));
});

test('rule 13 — switching a property off or on does not put the placement by hand', async () => {
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-tile');
  fireEvent.click(within(tileOf('Aventura')).getByRole('switch'));
  expect(seen.drafts[ID].properties[2].occupied).toBe(true);
  expect(seen.drafts[ID].byHand).toBeUndefined();
});

test('rules 4-6 — « Reste à placer » is the server\'s text and tone, above the tiles; hidden when the server sends none', async () => {
  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer({
    summary: { ok: false, text: '3 personnes sans couchage', remaining: { total: 3, adults: 2, children: 1, babies: 0, text: 'Reste à placer : 3 — 2 adultes · 1 enfant', tone: 'warning' } },
  }));
  const { unmount } = render(<Harness />);
  const line = await screen.findByTestId('remaining-to-place');
  expect(line).toHaveTextContent('Reste à placer : 3 — 2 adultes · 1 enfant');
  expect(line.compareDocumentPosition(screen.getByTestId('privatization-tiles')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  unmount();
  resetPreview();

  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer({ summary: { ok: false, text: '2 couchages adulte de trop', remaining: { ...REMAINING_OK, adults: -2, text: '2 adultes de trop', tone: 'error' } } }));
  const second = render(<Harness />);
  expect(await screen.findByText('2 adultes de trop')).toBeInTheDocument();
  second.unmount();
  resetPreview();

  pricingApi.previewPrivatizationQuote.mockResolvedValue(answer({ summary: { ok: true, text: '0 personne', remaining: null } }));
  render(<Harness party={{ adults: 0, children: 0, babies: 0 }} />);
  await screen.findAllByTestId('privatization-property-tile');
  expect(screen.queryByTestId('remaining-to-place')).toBeNull();
});

test('rule 4 — all placed reads « Tout le groupe est placé »', async () => {
  render(<Harness />);
  expect(await screen.findByText('Tout le groupe est placé')).toBeInTheDocument();
});

test('a read-only fiche shows the counters disabled and still reads « Reste à placer »', async () => {
  render(<Harness readOnly />);
  await screen.findAllByTestId('privatization-property-tile');
  expect(within(tileOf('Estiva')).getByLabelText('Adultes · Estiva')).toBeDisabled();
  expect(screen.getByTestId('remaining-to-place')).toBeInTheDocument();
});
