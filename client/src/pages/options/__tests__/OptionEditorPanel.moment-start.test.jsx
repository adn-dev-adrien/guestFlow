// specs/options/option-day-evening-prices.md rules 1 and 3 — turning « Prix selon le moment » on starts the four prices from the base price, the clock
// « Horaires du » shown by default is the one saved, and a stored price with cents reads with two digits.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { catalogueApi } from '../../../services/catalogueApi';
import { renderEditor, storedOption } from './optionEditorFixtures';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: (id) => ['linen', 'hourly-resources'].includes(id) }));
vi.mock('../../../services/catalogueApi', () => ({
  catalogueApi: {
    getOption: vi.fn(), createOption: vi.fn(), updateOption: vi.fn(), getOptionPropertyDefaults: vi.fn(), getResources: vi.fn(),
  },
}));

const CELLS = ['Journée · Semaine', 'Journée · Week-end', 'Soirée · Semaine', 'Soirée · Week-end'];

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getOptionPropertyDefaults.mockResolvedValue([]);
  catalogueApi.getResources.mockResolvedValue([{ id: 3, name: 'Bain nordique', priceType: 'per_hour' }]);
  catalogueApi.updateOption.mockResolvedValue({ ok: true });
});

const open = async (over = {}) => {
  catalogueApi.getOption.mockResolvedValue(storedOption({ title: 'Plateau', price: 22, ...over }));
  renderEditor();
  await screen.findByRole('heading', { name: 'Plateau', level: 2 });
  return userEvent.setup();
};

test('turned on, the four cells start from the base price and nothing is refused', async () => {
  const user = await open();
  await user.click(screen.getByRole('switch', { name: 'Prix selon le moment' }));
  CELLS.forEach((cell) => expect(screen.getByLabelText(cell)).toHaveValue('22'));
  expect(screen.queryByText('Prix requis')).toBeNull();
});

test('the only hourly resource shown in « Horaires du » is the clock saved', async () => {
  const user = await open();
  await user.click(screen.getByRole('switch', { name: 'Prix selon le moment' }));
  expect(await screen.findByRole('combobox', { name: 'Horaires du' })).toHaveTextContent('Bain nordique');
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(catalogueApi.updateOption.mock.calls[0][1].momentClockResourceId).toBe(3);
});

test('a stored price with cents reads with two digits', async () => {
  await open({ momentPricing: true, momentPrices: { weekDay: 22, weekEvening: 28.5, weekendDay: 25, weekendEvening: 32 }, momentClockResourceId: 3 });
  expect(screen.getByLabelText('Soirée · Semaine')).toHaveValue('28,50');
  expect(screen.getByLabelText('Journée · Semaine')).toHaveValue('22');
});
