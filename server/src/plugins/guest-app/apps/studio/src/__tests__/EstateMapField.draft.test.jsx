// specs/guest-app/guest-app-estate-map.md rules 20, 23 — the view kept, a dragged point, X, the unsaved-changes guard and the online switch.
import { expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { camera, card, flyTo, renderEstate, valueOf } from './estateFixtures';

vi.mock('@guest/components/EstateMap', () => import('./estateMapMock'));

const open = async (name) => userEvent.click(await screen.findByRole('button', { name: `pin ${name}` }));

it('« Garder cette vue » and a drag of the open card change the draft that is saved; X reverts it', async () => {
  camera.mockReturnValue({ zoom: 22, bearing: -38.123, pitch: 58 });
  const op = vi.fn(async () => ({ card: card(), value: valueOf([card()]) }));
  renderEstate({ cards: [card()], ctx: { op } });
  await open('Les brebis');
  expect(flyTo).toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();

  await userEvent.click(screen.getByRole('button', { name: 'Régler la vue' }));
  await userEvent.click(screen.getByRole('button', { name: 'Garder cette vue' }));
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();

  await userEvent.click(screen.getByRole('button', { name: 'Régler la vue' }));
  await userEvent.click(screen.getByRole('button', { name: 'Garder cette vue' }));
  await userEvent.click(screen.getByRole('button', { name: 'drag Les brebis' }));
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(op).toHaveBeenCalledWith('estateMap', 'update', {
    id: 1, card: expect.objectContaining({ lat: 45.2, lng: 4.7, view: { zoom: 21, bearing: -38.123, pitch: 58 } }),
  }));
});

it('asks before leaving a changed card, and moves a card that is not open at once', async () => {
  const other = card({ id: 2, title: { fr: 'Les ânes' } });
  const op = vi.fn(async () => ({ card: other, value: valueOf([card(), other]) }));
  renderEstate({ cards: [card(), other], ctx: { op } });
  await open('Les brebis');
  await userEvent.click(screen.getByRole('button', { name: 'drag Les ânes' }));
  expect(op).toHaveBeenCalledWith('estateMap', 'move', { id: 2, lat: 45.2, lng: 4.7 });

  await userEvent.type(screen.getAllByLabelText(/^Français/)[0], ' !');
  await open('Les ânes');
  expect(screen.getByText('Quitter sans enregistrer ?')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Rester' }));
  expect(screen.getAllByLabelText(/^Français/)[0]).toHaveValue('Les brebis !');
  await open('Les ânes');
  await userEvent.click(screen.getByRole('button', { name: 'Quitter' }));
  await waitFor(() => expect(screen.getAllByLabelText(/^Français/)[0]).toHaveValue('Les ânes'));
});

it('keeps « En ligne » off with its reason until title, cover and position are there', async () => {
  const ready = card({ id: 2, title: { fr: 'Les ânes' }, coverMediaId: 5 });
  const op = vi.fn(async () => ({ card: { ...ready, published: true }, value: valueOf([card(), { ...ready, published: true }]) }));
  renderEstate({ cards: [card(), ready], ctx: { op } });
  await open('Les brebis');
  expect(screen.getByRole('switch', { name: 'En ligne' })).toBeDisabled();
  expect(screen.getByText('Il manque la photo de couverture.')).toBeInTheDocument();

  await open('Les ânes');
  await userEvent.click(screen.getByRole('switch', { name: 'En ligne' }));
  expect(op).toHaveBeenCalledWith('estateMap', 'publish', { id: 2, published: true });
  await waitFor(() => expect(screen.getByRole('switch', { name: 'En ligne' })).toBeChecked());
});
