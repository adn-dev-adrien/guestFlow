// specs/options/option-purchase-reminder.md rule 1 — the switch « Rappel d'achat 2 jours avant » of a manual option.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { catalogueApi } from '../../../services/catalogueApi';
import { renderEditor, storedOption } from './optionEditorFixtures';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getOption: vi.fn(), createOption: vi.fn(), updateOption: vi.fn(), getOptionPropertyDefaults: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getOptionPropertyDefaults.mockResolvedValue([]);
});

const open = async (over = {}) => {
  catalogueApi.getOption.mockResolvedValue(storedOption(over));
  renderEditor();
  await screen.findByRole('heading', { name: over.title || 'Ménage', level: 2 });
  return userEvent.setup();
};
const theSwitch = () => screen.queryByRole('switch', { name: 'Rappel d\'achat 2 jours avant' });

test('a manual option shows the switch off, and saves it once turned on', async () => {
  catalogueApi.updateOption.mockResolvedValue({ ok: true });
  const user = await open({ title: 'Planche apéro' });
  expect(theSwitch()).not.toBeChecked();
  await user.click(theSwitch());
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(catalogueApi.updateOption.mock.calls[0][1].purchaseReminder).toBe(true);
});

test('a stored switch opens on', async () => {
  await open({ title: 'Planche apéro', purchaseReminder: 1 });
  expect(theSwitch()).toBeChecked();
});

test('breakfast has no switch', async () => {
  await open({ title: 'Petit déjeuner', autoOptionType: 'breakfast' });
  expect(theSwitch()).not.toBeInTheDocument();
});
