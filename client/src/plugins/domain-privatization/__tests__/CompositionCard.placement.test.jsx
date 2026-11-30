// specs/reservations/domain-privatization.md rules 4-7, 26, 27, §6; multi-property-stays.md rules 2, 3 — the composition card in privatization mode: one tile per property (Occupé / Bloqué seulement, the
// server's texts), the placement is the server's (proposed on the party, on demand), every refusal shows on the tile it names, the extra beds are
// tiles too, the ready suggestion adds a pre-filled extra bed on a click. Nothing is computed by the card.
import React, { useCallback, useState } from 'react';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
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
const PROPERTIES = [
  { id: 1, name: 'Granja', maxGuests: 6, maxBabies: 1 },
  { id: 2, name: 'Estiva', maxGuests: 4, maxBabies: 1 },
];
const DRAFT = {
  plugin: ID,
  properties: [
    { propertyId: 1, occupied: true, adults: 4, children: 2, babies: 1 },
    { propertyId: 2, occupied: true, adults: 0, children: 0, babies: 0 },
  ],
  extraBeds: [],
};
const placed = (over = {}) => ({
  adults: { party: 4, placed: 4, gapText: null },
  children: { party: 2, placed: 2, gapText: null },
  babies: { party: 1, placed: 1, gapText: null },
  ...over,
});
const TILES = {
  properties: [
    { propertyId: 1, name: 'Granja', occupied: true, beds: 6, taken: 6, babyBeds: 1, babiesTaken: 1, capacityText: '6 / 6 couchages · 1 bébé' },
    { propertyId: 2, name: 'Estiva', occupied: true, beds: 4, taken: 0, babyBeds: 1, babiesTaken: 0, capacityText: '0 / 4 couchages' },
  ],
  extraBeds: [],
};
const answer = (over = {}) => ({
  lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [],
  placement: placed(),
  summary: { ok: true, text: '7 personnes, toutes couchées · 2 logements occupés' },
  suggestion: null,
  tiles: TILES,
  ...over,
});
const MISSING = {
  missing: 3,
  text: 'Il manque 3 couchages.',
  actions: [
    { kind: 'openProperty', propertyId: 2, label: 'Ouvrir Estiva' },
    {
      kind: 'addExtraBed',
      label: 'Chambre d\'appoint (3 lits)',
      extraBed: { label: 'Chambre d\'appoint', propertyId: 1, beds: 3, adults: 3, children: 0, pricePerPersonNight: 35 },
    },
  ],
};

const seen = { drafts: null };
function Harness({ initialDraft = DRAFT, compositionRequest = null, refusal = null, party = { adults: 4, children: 2, babies: 1 } }) {
  const [drafts, setDrafts] = useState(initialDraft ? { [ID]: initialDraft } : {});
  // date-literal-ok: dates only travel to the mocked API, nothing compares them with today
  const [form, setForm] = useState({ startDate: '2027-06-25', endDate: '2027-06-27', ...party });
  const setPluginDraft = useCallback((id, value) => setDrafts((prev) => ({ ...prev, [id]: typeof value === 'function' ? value(prev[id]) : value })), []);
  seen.drafts = drafts;
  return (
    <ThemeProvider theme={theme}>
      <CompositionCard
        form={form}
        updateForm={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
        pluginDrafts={drafts}
        setPluginDraft={setPluginDraft}
        refusal={refusal}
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
  api.previewPrivatizationQuote.mockResolvedValue(answer());
  api.proposePrivatizationPlacement.mockResolvedValue({ placed: [] });
});

const tileOf = (name) => screen.getAllByTestId('privatization-property-tile').find((tile) => within(tile).queryByText(name));

test('shows nothing on a fiche that has no composition', () => {
  const { container } = render(<Harness initialDraft={null} />);
  expect(container.textContent).toBe('');
});

test('rule 27 — one tile per property with the server\'s capacity text; the three party counters stay visible', async () => {
  render(<Harness />);
  expect(await screen.findAllByTestId('privatization-property-tile')).toHaveLength(2);
  expect(within(tileOf('Granja')).getByText('6 / 6 couchages · 1 bébé')).toBeInTheDocument();
  expect(within(tileOf('Estiva')).getByText('0 / 4 couchages')).toBeInTheDocument();
  ['Adultes', 'Enfants · 2–17 ans', 'Bébés · moins de 2 ans'].forEach((label) => expect(screen.getByLabelText(label)).toBeInTheDocument());
});

test('rule 4 — a tile is Occupé or Bloqué seulement; closing a property drops its people and hands the set to the operator', async () => {
  render(<Harness initialDraft={{ ...DRAFT, occupiedAuto: true }} />);
  const granja = (await screen.findAllByTestId('privatization-property-tile'))[0];
  expect(within(granja).getByText('Occupé')).toBeInTheDocument();

  fireEvent.click(within(granja).getByRole('switch'));

  expect(within(tileOf('Granja')).getByText('Bloqué seulement')).toBeInTheDocument();
  expect(seen.drafts[ID].properties[0]).toEqual({
    propertyId: 1, occupied: false, adults: 0, children: 0, babies: 0, babyBeds: null,
  });
  expect(seen.drafts[ID].occupiedAuto).toBe(false);
});

test('rule 27 — a blocked-only tile reads the server\'s sentence and draws no beds or « Ajuster »', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({
    tiles: { ...TILES, properties: [TILES.properties[0], { ...TILES.properties[1], occupied: false, taken: 0, capacityText: 'Bloqué · personne, pas de ménage' }] },
  }));
  render(<Harness initialDraft={{ ...DRAFT, properties: [DRAFT.properties[0], { ...DRAFT.properties[1], occupied: false }] }} />);
  await screen.findAllByTestId('privatization-property-tile');
  const estiva = tileOf('Estiva');
  expect(within(estiva).getByText('Bloqué · personne, pas de ménage')).toBeInTheDocument();
  expect(within(estiva).queryByRole('button', { name: 'Ajuster' })).toBeNull();
});

test('rule 5 — « Ajuster » opens one stepper and asks the server to place the others around it', async () => {
  api.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, occupied: true, adults: 2, children: 1, babies: 1 }, { propertyId: 2, occupied: true, adults: 2, children: 1, babies: 0 }],
  });
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-tile');
  fireEvent.click(within(tileOf('Granja')).getByRole('button', { name: 'Ajuster' }));
  const field = within(tileOf('Granja')).getByLabelText('Personnes ici');
  fireEvent.change(field, { target: { value: '3' } });
  fireEvent.blur(field);

  await waitFor(() => expect(seen.drafts[ID].properties[1].adults).toBe(2));
  expect(api.proposePrivatizationPlacement).toHaveBeenCalledWith(expect.objectContaining({ override: { propertyId: 1, people: 3 }, occupiedFixed: true }));
});

test('rule 5 — « Ajuster » while the server still chooses the set pins that set (occupiedFixed, occupiedAuto off)', async () => {
  api.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, occupied: true, adults: 3, children: 1, babies: 0 }, { propertyId: 2, occupied: true, adults: 0, children: 0, babies: 0 }],
  });
  render(<Harness initialDraft={{ ...DRAFT, occupiedAuto: true }} />);
  await screen.findAllByTestId('privatization-property-tile');
  fireEvent.click(within(tileOf('Granja')).getByRole('button', { name: 'Ajuster' }));
  const field = within(tileOf('Granja')).getByLabelText('Personnes ici');
  fireEvent.change(field, { target: { value: '4' } });
  fireEvent.blur(field);

  await waitFor(() => expect(api.proposePrivatizationPlacement).toHaveBeenCalledWith(expect.objectContaining({ override: { propertyId: 1, people: 4 }, occupiedFixed: true })));
  await waitFor(() => expect(seen.drafts[ID].occupiedAuto).toBe(false));
});

test('rule 5 — « Répartir automatiquement » hands the occupied set back to the server and applies its placement, occupied included', async () => {
  api.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, occupied: true, adults: 3, children: 2, babies: 1 }, { propertyId: 2, occupied: false, adults: 0, children: 0, babies: 0 }],
  });
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: 'Répartir automatiquement' }));

  await waitFor(() => expect(seen.drafts[ID].properties[1].occupied).toBe(false));
  expect(seen.drafts[ID].properties[0]).toMatchObject({ adults: 3, children: 2, babies: 1 });
  expect(seen.drafts[ID].occupiedAuto).toBe(true);
  expect(api.proposePrivatizationPlacement).toHaveBeenCalledWith({
    // date-literal-ok: the harness's dates echoed back to the mocked API
    mode: 'privatization', startDate: '2027-06-25', endDate: '2027-06-27', adults: 4, children: 2, babies: 1,
    properties: DRAFT.properties, extraBeds: [], occupiedFixed: false, resetBabyBeds: true,
  });
});

test('§6 — a new privatization starts a draft the server places (the fewest properties), once', async () => {
  api.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, occupied: true, adults: 4, children: 2, babies: 1 }, { propertyId: 2, occupied: false, adults: 0, children: 0, babies: 0 }],
  });
  render(<Harness initialDraft={null} compositionRequest={{ plugin: ID, mode: 'privatization', seq: 'url' }} />);

  await waitFor(() => expect(seen.drafts[ID]).toBeTruthy());
  expect(seen.drafts[ID].plugin).toBe(ID);
  expect(seen.drafts[ID].occupiedAuto).toBe(true);
  await waitFor(() => expect(seen.drafts[ID].properties[1].occupied).toBe(false), { timeout: 3000 });
  expect(seen.drafts[ID].properties[0].adults).toBe(4);
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  expect(api.proposePrivatizationPlacement).toHaveBeenCalledTimes(1);
});

test('a fiche opened with its stored placement is not placed again', async () => {
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-tile');
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  expect(api.proposePrivatizationPlacement).not.toHaveBeenCalled();
});

test('rule 26 — the suggestion is the server\'s words with its buttons; « Ouvrir » flips the property to Occupé', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({ suggestion: MISSING, summary: { ok: false, text: '3 personnes sans couchage' } }));
  render(<Harness initialDraft={{ ...DRAFT, occupiedAuto: true, properties: [DRAFT.properties[0], { ...DRAFT.properties[1], occupied: false }] }} />);
  expect(await screen.findByText('Il manque 3 couchages.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Chambre d\'appoint (3 lits)' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir Estiva' }));

  expect(seen.drafts[ID].properties[1].occupied).toBe(true);
  expect(seen.drafts[ID].occupiedAuto).toBe(false);
});

test('rule 26 — the suggestion\'s extra bed is added exactly as the server pre-filled it, only on the click', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({ suggestion: MISSING, summary: { ok: false, text: '3 personnes sans couchage' } }));
  render(<Harness />);
  await screen.findByText('Il manque 3 couchages.');
  expect(seen.drafts[ID].extraBeds).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: 'Chambre d\'appoint (3 lits)' }));

  expect(seen.drafts[ID].extraBeds).toEqual([{ label: 'Chambre d\'appoint', propertyId: 1, beds: 3, adults: 3, children: 0, pricePerPersonNight: 35 }]);
});

test('rule 26 — nothing is suggested when everybody sleeps', async () => {
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-tile');
  expect(screen.queryByText(/Il manque/)).toBeNull();
});

test('rules 5-7 — a refusal shows on the tile it names, and a save refusal under the plan, never only in a dialog', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({
    refusals: [{ code: 'OVER_CAPACITY', field: 'properties.2.adults', message: 'Estiva : 4 personnes au plus' }],
  }));
  render(<Harness refusal={{ code: 'UNPLACED', field: 'placement', message: '1 enfant sans couchage' }} />);

  await waitFor(() => expect(within(tileOf('Estiva')).getByText('Estiva : 4 personnes au plus')).toBeInTheDocument());
  expect(await screen.findByText('1 enfant sans couchage')).toBeInTheDocument();
});

const BED = { id: 4, propertyId: 1, label: 'Chambre du haut', beds: 2, adults: 1, children: 0, pricePerPersonNight: 20 };
const BED_TILES = {
  ...TILES,
  extraBeds: [{ index: 0, id: 4, label: 'Chambre du haut', propertyId: 1, propertyName: 'Granja', beds: 2, taken: 1, pricePerPersonNight: 20, capacityText: '1 / 2 lits · Granja', priceText: '20,00 €/pers./nuit · sans taxe' }],
};

test('rule 27 — an extra bed is a tile: « Appoint », its capacity and price as the server wrote them; « Retirer » removes it', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({ tiles: BED_TILES }));
  render(<Harness initialDraft={{ ...DRAFT, extraBeds: [BED] }} />);
  const tile = await screen.findByTestId('extra-bed-tile');
  expect(within(tile).getByText('Appoint')).toBeInTheDocument();
  expect(within(tile).getByText('1 / 2 lits · Granja')).toBeInTheDocument();
  expect(within(tile).getByText('20,00 €/pers./nuit · sans taxe')).toBeInTheDocument();

  fireEvent.click(within(tile).getByRole('button', { name: 'Retirer Chambre du haut' }));
  expect(seen.drafts[ID].extraBeds).toEqual([]);
});

test('rule 6 — « Modifier » opens the line\'s fields in place; the price is ≥ 0 and refused on the line otherwise', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({ tiles: BED_TILES }));
  render(<Harness initialDraft={{ ...DRAFT, extraBeds: [BED] }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));

  const price = await screen.findByLabelText('Prix / pers. / nuit');
  fireEvent.change(price, { target: { value: '35' } });
  expect(seen.drafts[ID].extraBeds[0].pricePerPersonNight).toBe(35);
  fireEvent.change(price, { target: { value: '-3' } });
  expect(await screen.findByText('Montant ≥ 0')).toBeInTheDocument();
  expect(seen.drafts[ID].extraBeds[0].pricePerPersonNight).toBe(35);
});

test('rule 6 — an extra bed\'s refusal from the server shows on its own tile', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({
    tiles: BED_TILES,
    refusals: [{ code: 'OVER_CAPACITY', field: 'extraBeds.0.adults', message: '1 lit : 1 personne au plus' }],
  }));
  render(<Harness initialDraft={{ ...DRAFT, extraBeds: [BED] }} />);
  const tile = await screen.findByTestId('extra-bed-tile');
  expect(await within(tile).findByText('1 lit : 1 personne au plus')).toBeInTheDocument();
});

test('rule 6 — « Ajouter un couchage » adds a free line with no price invented', async () => {
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un couchage' }));
  expect(seen.drafts[ID].extraBeds).toEqual([{ propertyId: 1, label: 'Couchage d’appoint', beds: 2, adults: 0, children: 0, pricePerPersonNight: 0 }]);
});

test('the live preview is asked once for a burst of edits, with the draft as it ended (debounced)', async () => {
  render(<Harness />);
  await waitFor(() => expect(api.previewPrivatizationQuote).toHaveBeenCalledTimes(1));
  api.previewPrivatizationQuote.mockClear();

  const plus = () => screen.getByLabelText('Adultes').closest('.MuiTextField-root').querySelector('button[aria-label="Augmenter"]');
  fireEvent.click(plus());
  fireEvent.click(plus());

  await waitFor(() => expect(api.previewPrivatizationQuote).toHaveBeenCalledTimes(1), { timeout: 3000 });
  expect(api.previewPrivatizationQuote.mock.calls[0][0].adults).toBe(6);
});

test('without dates the plan waits for them instead of asking the server', async () => {
  api.previewPrivatizationQuote.mockClear();
  render(<Harness party={{ adults: 4, children: 0, babies: 0, startDate: '', endDate: '' }} />);
  expect(await screen.findByText('Les dates donnent le plan de couchage.')).toBeInTheDocument();
  expect(api.previewPrivatizationQuote).not.toHaveBeenCalled();
});
