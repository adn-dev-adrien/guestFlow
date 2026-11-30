// specs/reservations/composed-stay-shared-options.md rules 1, 2 — « Commune à tout le séjour » on the option form: a checkbox with its helper, saved with the option; on a NEW option it
// starts ticked when the category typed already holds a stay-wide option (the server's `stayWideCategories`), until the operator touches it.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import api from '../../api';
import { renderEditor, storedOption } from '../options/__tests__/optionEditorFixtures';

vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false }));
vi.mock('../../api', () => ({
  default: { getOption: vi.fn(), createOption: vi.fn(), updateOption: vi.fn(), getOptionPropertyDefaults: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.updateOption.mockResolvedValue({ ok: true });
  api.createOption.mockResolvedValue({ id: 99 });
  api.getOptionPropertyDefaults.mockResolvedValue([]);
});

const CHECKBOX = 'Commune à tout le séjour';

test('rule 1 — the checkbox and its helper show on the form, and the choice is saved with the option', async () => {
  const user = userEvent.setup();
  api.getOption.mockResolvedValue(storedOption({ title: 'Bière', stayWide: 1 }));
  renderEditor();
  const box = await screen.findByRole('checkbox', { name: new RegExp(CHECKBOX) });
  expect(box).toBeChecked();
  expect(screen.getByText(/l’option n’apparaît qu’une fois, pour tout le groupe/)).toBeInTheDocument();
  await user.click(box);
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(api.updateOption.mock.calls[0][1].stayWide).toBe(false);
});

test('rule 2 — a new option in a category that already holds a stay-wide option starts ticked', async () => {
  renderEditor({ optionId: null, props: { initialCategory: 'Boissons', stayWideCategories: ['Boissons'] } });
  expect(await screen.findByRole('checkbox', { name: new RegExp(CHECKBOX) })).toBeChecked();
});

test('rule 2 — in any other category it starts unticked, and typing a stay-wide category ticks it until the operator decides', async () => {
  const user = userEvent.setup();
  renderEditor({ optionId: null, props: { initialCategory: '', stayWideCategories: ['Boissons'] } });
  const box = await screen.findByRole('checkbox', { name: new RegExp(CHECKBOX) });
  expect(box).not.toBeChecked();
  await user.type(screen.getByLabelText('Catégorie'), 'Boissons');
  expect(box).toBeChecked();
  await user.click(box);
  await user.clear(screen.getByLabelText('Catégorie'));
  await user.type(screen.getByLabelText('Catégorie'), 'Boissons');
  expect(box).not.toBeChecked();
});
