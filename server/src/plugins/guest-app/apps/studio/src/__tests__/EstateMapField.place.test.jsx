// specs/guest-app/guest-app-estate-map.md rules 18-19 — « À placer », the starting models, one touch to place.
import { beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { card, renderEstate, valueOf } from './estateFixtures';

vi.mock('@guest/components/EstateMap', () => import('./estateMapMock'));

beforeEach(() => { window.localStorage.clear(); });

it('a model pre-fills its blocks, one touch places the card, the untouched blocks are not sent', async () => {
  const stored = card({ id: 9, title: { fr: 'Les ânes' }, lat: 45.161, lng: 4.629 });
  const op = vi.fn(async (key, name) => (name === 'create' ? { card: stored, value: valueOf([stored]) } : { card: {} }));
  renderEstate({ ctx: { op } });
  expect(screen.getByText('Aucune fiche')).toBeInTheDocument();

  await userEvent.click(screen.getAllByRole('button', { name: 'Ajouter' })[0]);
  await userEvent.click(screen.getByRole('menuitem', { name: 'Animaux' }));
  for (const name of ['Texte', 'Portraits', 'Encadré']) expect(screen.getByRole('region', { name })).toBeInTheDocument();
  expect(screen.getByText('Toucher la carte pour placer la fiche.')).toBeInTheDocument();

  await userEvent.click(await screen.findByRole('button', { name: 'map' }));
  expect(screen.queryByText('Toucher la carte pour placer la fiche.')).toBeNull();
  expect(screen.getByRole('button', { name: 'pin Nouvelle fiche' })).toBeInTheDocument();

  await userEvent.type(screen.getAllByLabelText(/^Français/)[0], 'Les ânes');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(op).toHaveBeenCalledWith('estateMap', 'create', {
    card: expect.objectContaining({ title: { fr: 'Les ânes' }, lat: 45.161, lng: 4.629, blocks: [] }),
  }));
  expect(await screen.findByText('Enregistré.')).toBeInTheDocument();
});

it('lists the cards to place first and shows a refusal on its block', async () => {
  const unplaced = card({ id: 2, title: { fr: 'Le four' }, lat: null, lng: null });
  const op = vi.fn(async (key, name) => {
    if (name === 'update') throw Object.assign(new Error('x'), { status: 422, errors: { 'estateMap.blocks[0]': 'Le texte de l’encadré est obligatoire.' } });
    return { card: {} };
  });
  renderEstate({ cards: [unplaced, card()], ctx: { op } });
  const group = screen.getByRole('group', { name: 'À placer' });
  expect(within(group).getByText('Le four')).toBeInTheDocument();

  await userEvent.click(within(group).getByRole('button', { name: /Le four/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Encadré' }));
  await userEvent.type(within(screen.getByRole('region', { name: 'Encadré' })).getAllByLabelText(/^Français/)[0], 'Attention');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await within(screen.getByRole('region', { name: 'Encadré' })).findByText('Le texte de l’encadré est obligatoire.')).toBeInTheDocument();
});
