// specs/site/promo-codes.md rules 1-4 — the dialog: the target picker (kind → all / a selection), « Générer », the server's refusals under the field, the frozen fields of a used code.
import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import promoCodesApi from '../promoCodesApi';
import PromoCodeDialog from '../PromoCodeDialog';
import {
  KINDS, code, matchMediaStub, renderWithShell,
} from './promoCodesFixtures';

vi.mock('../promoCodesApi', () => ({
  default: {
    targets: vi.fn(), generate: vi.fn(), create: vi.fn(), update: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  matchMediaStub();
  promoCodesApi.targets.mockResolvedValue({ targets: KINDS });
});

const open = (props = {}) => renderWithShell(<PromoCodeDialog open code={null} onClose={() => {}} onSaved={() => {}} {...props} />);

test('« Générer » fills the code with what the server proposes', async () => {
  promoCodesApi.generate.mockResolvedValue({ code: 'K7M2QXPA' });
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Générer' }));
  await waitFor(() => expect(screen.getByLabelText('Code')).toHaveValue('K7M2QXPA'));
});

test('a kind is chosen with all its items, or with a selection of them', async () => {
  promoCodesApi.create.mockResolvedValue({ code: code() });
  const onSaved = vi.fn();
  open({ onSaved });
  await userEvent.type(screen.getByLabelText('Code'), 'noel25');
  await userEvent.type(screen.getByLabelText('Pourcentage de remise'), '15');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  await userEvent.type(screen.getByLabelText('Début'), '2026-12-01');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  await userEvent.type(screen.getByLabelText('Fin'), '2026-12-31');
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Séjours' }));
  expect(screen.getByRole('radio', { name: 'Tous, y compris les futurs' })).toBeChecked();
  await userEvent.click(screen.getByRole('radio', { name: 'Une sélection' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Bains' }));
  await userEvent.click(screen.getByRole('button', { name: 'Créer le code' }));
  await waitFor(() => expect(promoCodesApi.create).toHaveBeenCalled());
  const sent = promoCodesApi.create.mock.calls[0][0];
  expect(sent.targets).toEqual([{ kind: 'lodging', items: [1, 2] }]);
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  expect(sent.startsAt).toBe('2026-12-01 00:00');
  // date-literal-ok: the suite runs on its own injected clock, never the real today
  expect(sent.endsAt).toBe('2026-12-31 23:59');
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
});

test('the server\'s refusal of a field is shown under that field and the dialog stays open', async () => {
  const refusal = Object.assign(new Error('x'), { errors: [{ field: 'code', message: 'Ce code existe déjà.' }, { field: 'targets', message: 'Choisir au moins un produit : séjours, bons cadeaux ou séances.' }] });
  promoCodesApi.create.mockRejectedValue(refusal);
  const onSaved = vi.fn();
  open({ onSaved });
  await userEvent.click(await screen.findByRole('button', { name: 'Créer le code' }));
  expect(await screen.findByText('Ce code existe déjà.')).toBeInTheDocument();
  expect(screen.getByText('Choisir au moins un produit : séjours, bons cadeaux ou séances.')).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
});

test('a code that already served keeps its code, value and products read-only; the end, the cap and the note stay editable', async () => {
  promoCodesApi.update.mockResolvedValue({ code: code() });
  open({ code: code({ used: 3 }) });
  expect(await screen.findByText(/Ce code a déjà servi/)).toBeInTheDocument();
  expect(screen.getByLabelText('Code')).toBeDisabled();
  expect(screen.getByLabelText('Pourcentage de remise')).toBeDisabled();
  expect(screen.getByLabelText('Fin')).not.toBeDisabled();
  expect(screen.getByLabelText('Nombre d’utilisations maximal')).not.toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Générer' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(promoCodesApi.update).toHaveBeenCalledWith(1, expect.objectContaining({ code: 'NOEL25', value: '15' })));
});
