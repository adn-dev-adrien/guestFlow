// specs/options/option-day-evening-prices.md rules 1-4, 11 — the switch « Prix selon le moment »: the grid replaces « Prix de base », the « Prix » column of the
// property table goes away, the server's refusals land under their cell, and the « Linge » section is listed for every option while the linen plugin is on.
import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { catalogueApi } from '../../../services/catalogueApi';
import { renderEditor, storedOption } from './optionEditorFixtures';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: (id) => ['linen', 'hourly-resources'].includes(id) }));
vi.mock('../../../services/catalogueApi', () => ({
  catalogueApi: {
    getOption: vi.fn(), createOption: vi.fn(), updateOption: vi.fn(), getOptionPropertyDefaults: vi.fn(), getResources: vi.fn(),
  },
}));

const GRID = {
  weekDay: 12, weekEvening: 15, weekendDay: 14, weekendEvening: 18,
};

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getOptionPropertyDefaults.mockResolvedValue([]);
  catalogueApi.getResources.mockResolvedValue([{ id: 3, name: 'Bain nordique', priceType: 'per_hour' }, { id: 4, name: 'Vélo', priceType: 'per_stay' }]);
});

const open = async (over = {}) => {
  catalogueApi.getOption.mockResolvedValue(storedOption({ title: 'Plateau', price: 12, ...over }));
  renderEditor();
  await screen.findByRole('heading', { name: 'Plateau', level: 2 });
  return userEvent.setup();
};

test('off by default: « Prix de base » and the « Prix » column stay, no grid', async () => {
  await open();
  expect(screen.getByRole('switch', { name: 'Prix selon le moment' })).not.toBeChecked();
  expect(screen.getByLabelText('Prix de base')).toBeInTheDocument();
  expect(screen.getByLabelText('Prix · Granja')).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Prix selon le moment' })).toBeNull();
});

test('turned on: the grid replaces « Prix de base », the column « Prix » disappears, « Horaires du » is offered', async () => {
  const user = await open();
  await user.click(screen.getByRole('switch', { name: 'Prix selon le moment' }));
  const grid = screen.getByRole('group', { name: 'Prix selon le moment' });
  expect(within(grid).getByLabelText('Journée · Semaine')).toBeInTheDocument();
  expect(within(grid).getByLabelText('Soirée · Week-end')).toBeInTheDocument();
  expect(screen.queryByLabelText('Prix de base')).toBeNull();
  expect(screen.queryByLabelText('Prix · Granja')).toBeNull();
  expect(screen.getByLabelText('Proposée · Granja')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Horaires du' })).toHaveTextContent('Bain nordique');
});

test('a blank cell is refused under it and blocks the save; four prices are sent with the comma accepted', async () => {
  catalogueApi.updateOption.mockResolvedValue({ ok: true });
  const user = await open();
  await user.click(screen.getByRole('switch', { name: 'Prix selon le moment' }));
  for (const cell of ['Journée · Semaine', 'Journée · Week-end', 'Soirée · Semaine', 'Soirée · Week-end']) await user.clear(screen.getByLabelText(cell));
  await user.type(screen.getByLabelText('Journée · Semaine'), '12,5');
  await user.type(screen.getByLabelText('Journée · Week-end'), '14');
  await user.type(screen.getByLabelText('Soirée · Semaine'), '15');
  expect(await screen.findByText('Prix requis')).toBeInTheDocument();
  await user.type(screen.getByLabelText('Soirée · Week-end'), '18');
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  const sent = catalogueApi.updateOption.mock.calls[0][1];
  expect(sent.momentPricing).toBe(true);
  expect(sent.momentPrices).toEqual({
    weekDay: 12.5, weekendDay: 14, weekEvening: 15, weekendEvening: 18,
  });
});

test('a stored grid opens on; the server refusal of a cell lands under that cell', async () => {
  const err = Object.assign(new Error('x'), { status: 422, details: [{ field: 'momentPrices.weekendEvening', message: '2 décimales max' }] });
  catalogueApi.updateOption.mockRejectedValue(err);
  const user = await open({ momentPricing: true, momentPrices: GRID, momentClockResourceId: 3 });
  expect(screen.getByRole('switch', { name: 'Prix selon le moment' })).toBeChecked();
  expect(screen.getByLabelText('Soirée · Week-end')).toHaveValue('18');
  await user.type(screen.getByLabelText('Journée · Semaine'), '0');
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('2 décimales max')).toBeInTheDocument();
});

test.each(['percent_of_stay', 'free', 'per_night'])('rule 2 — not offered on the price type %s', async (priceType) => {
  await open({ priceType });
  expect(screen.queryByRole('switch', { name: 'Prix selon le moment' })).toBeNull();
});

test('rule 2 — a planning card, whatever its price type but a percentage, offers it', async () => {
  await open({ priceType: 'per_night', showsPlanningCard: 1 });
  expect(screen.getByRole('switch', { name: 'Prix selon le moment' })).toBeInTheDocument();
});

test('rule 11 — « Linge » is listed for every option and holds the bathrobe switch', async () => {
  await open();
  const section = document.querySelector('[data-side-panel-section="linen"]');
  expect(within(section).getByRole('heading', { name: 'Linge' })).toBeInTheDocument();
  expect(within(section).getByRole('switch', { name: 'Peignoir' })).toBeInTheDocument();
});
