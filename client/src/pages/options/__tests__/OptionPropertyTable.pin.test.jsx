// specs/options/option-pin-per-property.md rule 2 — the « Toujours visible » column of « Logements et prix ».
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { catalogueApi } from '../../../services/catalogueApi';
import { renderEditor, storedOption } from './optionEditorFixtures';

vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getOption: vi.fn(), createOption: vi.fn(), updateOption: vi.fn(), getOptionPropertyDefaults: vi.fn() } }));
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.updateOption.mockResolvedValue({ ok: true });
});

const open = async (over = {}) => {
  catalogueApi.getOption.mockResolvedValue(storedOption({ title: 'Petit déjeuner', category: 'Restauration', pinnedPropertyIds: [1, 2], ...over }));
  renderEditor();
  await screen.findByRole('heading', { name: 'Petit déjeuner' });
};
const pin = (name) => screen.getByRole('switch', { name: `Toujours visible · ${name}` });
const save = async (user) => {
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  return catalogueApi.updateOption.mock.calls[0][1];
};

// specs/options/option-pin-per-property.md rule 3 — the checkbox under the category field is gone.
test('no checkbox under the category field', async () => {
  await open();
  expect(screen.queryByRole('checkbox', { name: /Toujours visible/ })).not.toBeInTheDocument();
});

test('no category → no column', async () => {
  await open({ category: '' });
  expect(screen.queryByRole('switch', { name: /Toujours visible/ })).not.toBeInTheDocument();
});

test('a switch per property carries the stored pin; turning one off is sent in pinnedPropertyIds', async () => {
  const user = userEvent.setup();
  await open();
  expect(pin('Granja')).toBeChecked();
  expect(pin('Estiva')).toBeChecked();
  await user.click(pin('Granja'));
  expect((await save(user)).pinnedPropertyIds).toEqual([2]);
});

test('the switch is disabled where « Proposée » is off, and turning « Proposée » off clears the pin', async () => {
  const user = userEvent.setup();
  await open();
  await user.click(screen.getByRole('switch', { name: 'Proposée · Granja' }));
  expect(pin('Granja')).toBeDisabled();
  expect(pin('Granja')).not.toBeChecked();
  expect((await save(user)).pinnedPropertyIds).toEqual([2]);
});
