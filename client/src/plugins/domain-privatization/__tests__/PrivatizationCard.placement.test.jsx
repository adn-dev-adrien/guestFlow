// specs/reservations/domain-privatization.md rules 4-7, §6 — the composition card: one row per property (Occupé / Bloqué seulement),
// the steppers stop at the property's capacity, the placement is the server's (proposed on the party, on demand), every refusal shows on
// the line it names, the extra beds are free lines. Nothing is computed by the card.
import React, { useCallback, useState } from 'react';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

vi.mock('../../../api', () => ({
  default: { previewPrivatizationQuote: vi.fn(), proposePrivatizationPlacement: vi.fn() },
}));

import api from '../../../api';
import PrivatizationCard from '../PrivatizationCard';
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
const answer = (over = {}) => ({
  lines: [], subtotal: 0, touristTax: [], total: 0, info: [], refusals: [],
  placement: placed(),
  properties: PROPERTIES.map((p) => ({ propertyId: p.id, name: p.name, maxGuests: p.maxGuests, maxBabies: p.maxBabies })),
  ...over,
});

const seen = { drafts: null };
function Harness({ initialDraft = DRAFT, compositionRequest = null, refusal = null, party = { adults: 4, children: 2, babies: 1 } }) {
  const [drafts, setDrafts] = useState(initialDraft ? { [ID]: initialDraft } : {});
  // date-literal-ok: dates only travel to the mocked API, nothing compares them with today
  const [form, setForm] = useState({ startDate: '2027-06-25', endDate: '2027-06-27', ...party });
  const setPluginDraft = useCallback((id, value) => setDrafts((prev) => ({ ...prev, [id]: typeof value === 'function' ? value(prev[id]) : value })), []);
  seen.drafts = drafts;
  return (
    <ThemeProvider theme={theme}>
      <PrivatizationCard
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

const rowOf = (name) => screen.getAllByTestId('privatization-property-row').find((row) => within(row).queryByText(name));

test('shows nothing on a fiche that has no composition', () => {
  const { container } = render(<Harness initialDraft={null} />);
  expect(container.textContent).toBe('');
});

test('rule 4 — one row per property, each Occupé or Bloqué seulement; closing a property drops its people and its steppers', async () => {
  render(<Harness />);
  expect(await screen.findAllByTestId('privatization-property-row')).toHaveLength(2);
  const granja = rowOf('Granja');
  expect(within(granja).getByText('Occupé')).toBeInTheDocument();

  fireEvent.click(within(granja).getByRole('switch'));

  expect(within(rowOf('Granja')).getByText('Bloqué seulement')).toBeInTheDocument();
  expect(within(rowOf('Granja')).queryByLabelText('Adultes')).toBeNull();
  expect(seen.drafts[ID].properties[0]).toEqual({ propertyId: 1, occupied: false, adults: 0, children: 0, babies: 0 });
});

test('rule 5 — the steppers stop at the property capacity: adults + children never above its couchages, babies never above its lits bébé', async () => {
  render(<Harness initialDraft={{ ...DRAFT, properties: [{ propertyId: 1, occupied: true, adults: 4, children: 2, babies: 1 }, DRAFT.properties[1]] }} />);
  const granja = await waitFor(() => rowOf('Granja'));
  const plusOf = (label) => within(granja).getByLabelText(label).closest('.MuiTextField-root').querySelector('button[aria-label="Augmenter"]');
  expect(plusOf('Adultes')).toBeDisabled();
  expect(plusOf('Enfants')).toBeDisabled();
  expect(plusOf('Bébés')).toBeDisabled();
  const estiva = rowOf('Estiva');
  expect(within(estiva).getByLabelText('Adultes').closest('.MuiTextField-root').querySelector('button[aria-label="Augmenter"]')).not.toBeDisabled();
});

test('rule 5 — « Répartir automatiquement » sends the party and the draft, and applies the server\'s placement as it is', async () => {
  api.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, adults: 3, children: 2, babies: 1 }, { propertyId: 2, adults: 1, children: 0, babies: 0 }],
  });
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: 'Répartir automatiquement' }));

  await waitFor(() => expect(seen.drafts[ID].properties[1].adults).toBe(1));
  expect(seen.drafts[ID].properties[0]).toMatchObject({ adults: 3, children: 2, babies: 1 });
  expect(api.proposePrivatizationPlacement).toHaveBeenCalledWith({
    // date-literal-ok: the harness's dates echoed back to the mocked API
    startDate: '2027-06-25', endDate: '2027-06-27', adults: 4, children: 2, babies: 1,
    properties: DRAFT.properties, extraBeds: [],
  });
});

test('§6 — a new privatization starts a draft with every property occupied, and asks the server for the first placement', async () => {
  api.proposePrivatizationPlacement.mockResolvedValue({
    placed: [{ propertyId: 1, adults: 4, children: 2, babies: 1 }, { propertyId: 2, adults: 0, children: 0, babies: 0 }],
  });
  render(<Harness initialDraft={null} compositionRequest={ID} />);

  await waitFor(() => expect(seen.drafts[ID]).toBeTruthy());
  expect(seen.drafts[ID].plugin).toBe(ID);
  expect(seen.drafts[ID].properties.map((p) => p.occupied)).toEqual([true, true]);
  await waitFor(() => expect(seen.drafts[ID].properties[0].adults).toBe(4), { timeout: 3000 });
  expect(api.proposePrivatizationPlacement).toHaveBeenCalledTimes(1);
});

test('a fiche opened with its stored placement is not placed again', async () => {
  render(<Harness />);
  await screen.findAllByTestId('privatization-property-row');
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  expect(api.proposePrivatizationPlacement).not.toHaveBeenCalled();
});

test('rule 7 — the placement status is the server\'s: a gap reads as the server worded it, no gap reads « Tout le monde est couché »', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({ placement: placed({ adults: { party: 4, placed: 2, gapText: '2 adultes sans couchage', remedy: 'Placer dans un logement occupé ou un couchage d’appoint.' } }) }));
  const { unmount } = render(<Harness />);
  expect(await screen.findByText('2 adultes sans couchage')).toBeInTheDocument();
  expect(screen.getByText('Placer dans un logement occupé ou un couchage d’appoint.')).toBeInTheDocument();
  expect(screen.queryByText(/Tout le monde est couché/)).toBeNull();
  unmount();

  resetPreview();
  api.previewPrivatizationQuote.mockResolvedValue(answer({ placement: placed({ adults: { party: 2, placed: 4, gapText: '2 couchages adulte de trop', remedy: 'Retirer d’un logement ou d’un couchage d’appoint.' } }) }));
  const surplus = render(<Harness />);
  expect(await screen.findByText('Retirer d’un logement ou d’un couchage d’appoint.')).toBeInTheDocument();
  expect(screen.queryByText(/Placer dans/)).toBeNull();
  surplus.unmount();

  resetPreview();
  api.previewPrivatizationQuote.mockResolvedValue(answer());
  render(<Harness />);
  expect(await screen.findByText(/Tout le monde est couché : 4 adultes, 2 enfants, 1 bébé/)).toBeInTheDocument();
});

test('rules 5-7 — a refusal shows on the property it names, and a save refusal under the placement, never only in a dialog', async () => {
  api.previewPrivatizationQuote.mockResolvedValue(answer({
    refusals: [{ code: 'OVER_CAPACITY', field: 'properties.2.adults', message: 'Estiva : 4 personnes au plus' }],
  }));
  render(<Harness refusal={{ code: 'UNPLACED', field: 'placement', message: '1 enfant sans couchage' }} />);

  const estiva = await waitFor(() => { const row = rowOf('Estiva'); expect(within(row).getByText('Estiva : 4 personnes au plus')).toBeInTheDocument(); return row; });
  expect(within(estiva).getByText('Estiva : 4 personnes au plus')).toBeInTheDocument();
  expect(await screen.findByText('1 enfant sans couchage')).toBeInTheDocument();
});

test('rule 6 — an extra bed is a free line: added with no price invented, priced ≥ 0 on the line, removed', async () => {
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un couchage' }));

  expect(seen.drafts[ID].extraBeds).toEqual([{ propertyId: 1, label: 'Couchage d\'appoint', beds: 2, adults: 0, children: 0, pricePerPersonNight: 0 }]);
  const price = await screen.findByLabelText('Prix / pers. / nuit');
  fireEvent.change(price, { target: { value: '35' } });
  expect(seen.drafts[ID].extraBeds[0].pricePerPersonNight).toBe(35);

  fireEvent.change(price, { target: { value: '-3' } });
  expect(await screen.findByText('Montant ≥ 0')).toBeInTheDocument();
  expect(seen.drafts[ID].extraBeds[0].pricePerPersonNight).toBe(35);

  fireEvent.click(screen.getByRole('button', { name: 'Supprimer le couchage' }));
  expect(seen.drafts[ID].extraBeds).toEqual([]);
});

test('rule 6 — an extra bed\'s refusal from the server shows on its own line', async () => {
  const bed = { propertyId: 1, label: 'Chambre du haut', beds: 1, adults: 0, children: 0, pricePerPersonNight: 20 };
  api.previewPrivatizationQuote.mockResolvedValue(answer({
    refusals: [{ code: 'OVER_CAPACITY', field: 'extraBeds.0.adults', message: '1 lit : 1 personne au plus' }],
  }));
  render(<Harness initialDraft={{ ...DRAFT, extraBeds: [bed] }} />);
  const line = await screen.findByTestId('extra-bed-row');
  expect(await within(line).findByText('1 lit : 1 personne au plus')).toBeInTheDocument();
});

test('the live preview is asked once for a burst of edits, with the draft as it ended (debounced)', async () => {
  render(<Harness />);
  await waitFor(() => expect(api.previewPrivatizationQuote).toHaveBeenCalledTimes(1));
  api.previewPrivatizationQuote.mockClear();

  const estiva = rowOf('Estiva');
  const plus = () => within(rowOf('Estiva')).getByLabelText('Adultes').closest('.MuiTextField-root').querySelector('button[aria-label="Augmenter"]');
  fireEvent.click(plus());
  fireEvent.click(plus());
  expect(estiva).toBeTruthy();

  await waitFor(() => expect(api.previewPrivatizationQuote).toHaveBeenCalledTimes(1), { timeout: 3000 });
  expect(api.previewPrivatizationQuote.mock.calls[0][0].properties[1].adults).toBe(2);
});

test('rule 6 — removing an extra bed keeps what is being typed on the line it was typed on', async () => {
  render(<Harness />);
  const add = await screen.findByRole('button', { name: 'Ajouter un couchage' });
  fireEvent.click(add);
  fireEvent.click(add);
  fireEvent.click(add);
  const prices = () => screen.getAllByLabelText('Prix / pers. / nuit');
  fireEvent.change(prices()[1], { target: { value: 'abc' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Supprimer le couchage' })[0]);
  expect(prices().map((input) => input.value)).toEqual(['abc', '0']);
});
