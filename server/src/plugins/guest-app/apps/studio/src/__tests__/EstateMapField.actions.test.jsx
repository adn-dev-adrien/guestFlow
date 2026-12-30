// specs/guest-app/guest-app-estate-map.md rules 24, 29, 31 — import with its refusals, export, removal; rule 23 — the preview of the draft.
import { expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api } from '../services/api';
import { card, renderEstate, valueOf } from './estateFixtures';

vi.mock('@guest/components/EstateMap', () => import('./estateMapMock'));

it('lists every refusal of an imported recipe', async () => {
  vi.spyOn(api, 'importEstateCard').mockRejectedValue(Object.assign(new Error('x'), {
    status: 422, errors: [{ field: 'title', message: 'Le titre est obligatoire.' }, { field: 'blocks[0]', message: 'Une photo est introuvable.' }],
  }));
  renderEstate();
  await userEvent.upload(screen.getByLabelText('Importer'), new File(['z'], 'brebis.zip', { type: 'application/zip' }));
  expect(await screen.findByText('title : Le titre est obligatoire.')).toBeInTheDocument();
  expect(screen.getByText('blocks[0] : Une photo est introuvable.')).toBeInTheDocument();
});

it('previews the draft, offers the export, and removes after a confirmation', async () => {
  const op = vi.fn(async (key, name) => (name === 'preview' ? { card: { title: 'Les brebis' } } : { card: { ok: true }, value: valueOf([]) }));
  renderEstate({ cards: [card()], ctx: { op } });
  await userEvent.click(await screen.findByRole('button', { name: 'pin Les brebis' }));
  await waitFor(() => expect(op).toHaveBeenCalledWith('estateMap', 'preview', { card: expect.objectContaining({ title: { fr: 'Les brebis' } }), lang: 'fr' }));
  expect(screen.getByRole('link', { name: 'Exporter' })).toHaveAttribute('href', '/api/guest-app/estate-cards/1/recipe');

  await userEvent.click(screen.getByRole('button', { name: 'Supprimer' }));
  expect(screen.getByText('« Les brebis » disparaît de la carte.')).toBeInTheDocument();
  await userEvent.click(screen.getAllByRole('button', { name: 'Supprimer' }).at(-1));
  expect(await screen.findByText('Fiche supprimée.')).toBeInTheDocument();
  expect(op).toHaveBeenCalledWith('estateMap', 'remove', { id: 1 });
});
