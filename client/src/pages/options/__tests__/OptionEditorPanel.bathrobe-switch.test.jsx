// specs/linen/bathrobe-stay-option.md §3.A rule 1 and §10 « The switch » — the « Peignoir » switch of the
// option editor (in its « Linge » section): sent as `countsAsBathrobe`, and the server's 422 lands on the switch.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { catalogueApi } from '../../../services/catalogueApi';
import { renderEditor, storedOption } from './optionEditorFixtures';

// Rule 11 of specs/options/option-day-evening-prices.md: the switch lives in « Linge », listed while the linen plugin is on.
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: (id) => id === 'linen' }));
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

test('the switch is off by default, in the Linge section, and sent when turned on', async () => {
  catalogueApi.updateOption.mockResolvedValue({ ok: true });
  const user = await open({ title: 'Peignoir' });
  const sw = screen.getByRole('switch', { name: 'Peignoir' });
  expect(sw).not.toBeChecked();
  expect(sw.closest('[data-side-panel-section]')).toHaveAttribute('data-side-panel-section', 'linen');
  await user.click(sw);
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(catalogueApi.updateOption.mock.calls[0][1].countsAsBathrobe).toBe(true);
});

test('a stored bathrobe opens with the switch on', async () => {
  await open({ title: 'Peignoir', countsAsBathrobe: 1 });
  expect(screen.getByRole('switch', { name: 'Peignoir' })).toBeChecked();
});

test('the 422 on countsAsBathrobe shows its French message on the switch', async () => {
  const err = Object.assign(new Error('x'), {
    status: 422,
    details: [{ field: 'countsAsBathrobe', message: 'Le peignoir se vend à l’unité : prix par séjour.' }],
  });
  catalogueApi.updateOption.mockRejectedValue(err);
  const user = await open({ title: 'Peignoir' });
  await user.click(screen.getByRole('switch', { name: 'Peignoir' }));
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('Le peignoir se vend à l’unité : prix par séjour.')).toBeInTheDocument();
});
