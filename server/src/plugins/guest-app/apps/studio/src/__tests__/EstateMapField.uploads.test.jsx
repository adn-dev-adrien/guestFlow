// specs/guest-app/guest-app-estate-map.md rules 21, 23 — photos that finish uploading reach the card they were sent for, saved or left meanwhile.
import { expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { card, renderEstate, valueOf } from './estateFixtures';
import { photo } from './mediaHost';

vi.mock('@guest/components/EstateMap', () => import('./estateMapMock'));

const portraits = card({ coverMediaId: 5, blocks: [{ type: 'portraits', data: { items: [{ mediaId: 5, name: 'Vanille' }] } }] });
const other = card({ ...portraits, id: 2, title: { fr: 'Les ânes' } });
const open = async (name) => userEvent.click(await screen.findByRole('button', { name: `pin ${name}` }));
const title = () => screen.getAllByLabelText(/^Français/)[0];
const save = () => screen.getByRole('button', { name: 'Enregistrer' });

/** The two cards, the first one open with a photo on its way; `arrive()` ends the upload. */
const sending = async (op) => {
  let arrive;
  const upload = () => new Promise((resolve) => { arrive = () => act(async () => resolve({ id: 9 })); });
  renderEstate({ cards: [portraits, other], ctx: { op }, upload });
  await open('Les brebis');
  fireEvent.drop(screen.getByRole('button', { name: 'Ajouter des photos' }).parentElement, { dataTransfer: { files: [photo('a.jpg')] } });
  await waitFor(() => expect(arrive).toBeDefined());
  return () => arrive();
};

it('a photo and words that arrive after « Enregistrer » stay in the draft, still to save', async () => {
  let answer;
  const op = vi.fn((field, name, body) => (name === 'update'
    ? new Promise((resolve) => { answer = () => act(async () => resolve({ card: { ...portraits, title: body.card.title }, value: valueOf([portraits, other]) })); })
    : Promise.resolve({ card: portraits })));
  const arrive = await sending(op);
  await userEvent.type(title(), ' !');
  await userEvent.click(save());
  await userEvent.type(title(), '?');
  await answer();
  await waitFor(() => expect(save()).toBeEnabled());
  expect(title()).toHaveValue('Les brebis !?');
  await arrive();
  expect(screen.getAllByLabelText('Nom')).toHaveLength(2);
});

it('a photo that arrives once another card is open changes nothing there', async () => {
  const arrive = await sending(vi.fn(async () => ({ card: portraits })));
  await open('Les ânes');
  await waitFor(() => expect(title()).toHaveValue('Les ânes'));
  await arrive();
  expect(screen.getAllByLabelText('Nom')).toHaveLength(1);
  expect(save()).toBeDisabled();
});
