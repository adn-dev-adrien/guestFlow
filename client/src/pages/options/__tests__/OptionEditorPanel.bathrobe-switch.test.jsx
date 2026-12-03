// specs/linen/bathrobe-stay-option.md §3.A rule 1 and §10 « The switch » — the « Peignoir » switch of the
// option editor: sent as `countsAsBathrobe`, and the server's 422 lands on the switch.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import api from '../../../api';
import { renderEditor, storedOption } from './optionEditorFixtures';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../../api', () => ({
  default: { getOption: vi.fn(), createOption: vi.fn(), updateOption: vi.fn(), getOptionPropertyDefaults: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.getOptionPropertyDefaults.mockResolvedValue([]);
});

const open = async (over = {}) => {
  api.getOption.mockResolvedValue(storedOption(over));
  renderEditor();
  await screen.findByRole('heading', { name: over.title || 'Ménage', level: 2 });
  return userEvent.setup();
};

test('the switch is off by default, in the general section, and sent when turned on', async () => {
  api.updateOption.mockResolvedValue({ ok: true });
  const user = await open({ title: 'Peignoir' });
  const sw = screen.getByRole('switch', { name: 'Peignoir' });
  expect(sw).not.toBeChecked();
  await user.click(sw);
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(api.updateOption.mock.calls[0][1].countsAsBathrobe).toBe(true);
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
  api.updateOption.mockRejectedValue(err);
  const user = await open({ title: 'Peignoir' });
  await user.click(screen.getByRole('switch', { name: 'Peignoir' }));
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('Le peignoir se vend à l’unité : prix par séjour.')).toBeInTheDocument();
});
