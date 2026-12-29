// specs/guest-app/guest-app-estate-map.md rule 19 — a card « À placer » dragged from the list and dropped on the map.
import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { card, pointAt, renderEstate, valueOf } from './estateFixtures';

vi.mock('@guest/components/EstateMap', () => import('./estateMapMock'));

const OVEN = card({ id: 2, title: { fr: 'Le four' }, lat: null, lng: null });
const AT = { lat: 45.17, lng: 4.63 };

beforeEach(() => {
  window.localStorage.clear();
  // jsdom has no PointerEvent: without it a fired pointer event loses its position.
  window.PointerEvent = window.MouseEvent;
  pointAt.mockReset().mockImplementation((x) => (x > 500 ? AT : null));
});

const opened = async (cards = [OVEN, card()]) => {
  const op = vi.fn(async (key, name) => (name === 'move' ? { card: {}, value: valueOf(cards) } : { card: {} }));
  renderEstate({ cards, ctx: { op } });
  await screen.findByRole('button', { name: 'map' });
  return op;
};
const handle = () => screen.getByTitle('Placer Le four');
const drag = (x) => {
  fireEvent.pointerDown(handle(), { clientX: 20, clientY: 300 });
  fireEvent.pointerMove(handle(), { clientX: x, clientY: 200 });
};
const release = (x) => fireEvent.pointerUp(handle(), { clientX: x, clientY: 200 });
const moves = (op) => op.mock.calls.filter((c) => c[1] === 'move');

it('dropped on the map, the card is written there', async () => {
  const op = await opened();
  expect(screen.getByText('Glisser sur la carte')).toBeInTheDocument();
  drag(600);
  expect(screen.getByTestId('place-ghost')).toBeInTheDocument();
  await act(async () => { release(600); });
  expect(moves(op)).toEqual([['estateMap', 'move', { id: 2, ...AT }]]);
  expect(screen.queryByTestId('place-ghost')).toBeNull();
});

it('a press without movement, a drop outside, Escape or a cancelled pointer write nothing', async () => {
  const op = await opened();
  fireEvent.pointerDown(handle(), { clientX: 600, clientY: 200 });
  release(600);
  drag(100);
  release(100);
  drag(600);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByTestId('place-ghost')).toBeNull();
  release(600);
  drag(600);
  fireEvent.pointerCancel(handle());
  release(600);
  expect(moves(op)).toEqual([]);
});

it('dropping another card keeps the open card’s draft', async () => {
  const op = await opened();
  await userEvent.click(screen.getByRole('button', { name: /Les brebis.*Brouillon/ }));
  await userEvent.type(screen.getAllByLabelText(/^Français/)[0], ' du haut');
  drag(600);
  await act(async () => { release(600); });
  expect(moves(op)).toHaveLength(1);
  expect(screen.getAllByLabelText(/^Français/)[0]).toHaveValue('Les brebis du haut');
});

it('the open card dropped on the map is placed in its draft, saved by the bar', async () => {
  const op = await opened();
  await userEvent.click(screen.getByRole('button', { name: /Le four/ }));
  drag(600);
  release(600);
  expect(moves(op)).toEqual([]);
  expect(screen.getByRole('button', { name: 'pin Le four' })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
});

it('near the edge of the screen the page scrolls, until the drag ends', async () => {
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  await opened();
  fireEvent.pointerDown(handle(), { clientX: 20, clientY: 300 });
  fireEvent.pointerMove(handle(), { clientX: 20, clientY: 40 });
  await waitFor(() => expect(scrollBy).toHaveBeenCalledWith(0, -10));
  fireEvent.pointerUp(handle(), { clientX: 20, clientY: 40 });
  scrollBy.mockClear();
  await new Promise((r) => { setTimeout(r, 60); });
  expect(scrollBy).not.toHaveBeenCalled();
  scrollBy.mockRestore();
});
