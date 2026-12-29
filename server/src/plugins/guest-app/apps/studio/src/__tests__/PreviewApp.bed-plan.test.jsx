// specs/guest-app/guest-app-party-and-beds.md rule 39 — the « Couchages » preview is the guest's editor on the draft's plan: nothing is sent or kept, a plan change restarts it on the
// floor that changed, a language change keeps the taps.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import PreviewApp, { BUILD_ID, MESSAGE_SOURCE } from '../preview/PreviewApp';

const floor = (i, name, roomName) => ({
  id: `f${i}`, name, rooms: [{ id: `f${i}-r0`, name: roomName, cots: 0, note: null, beds: [{ id: `f${i}-r0-b0`, type: 'double', extra: false, places: 2, note: null }] }],
});
const model = (floors) => ({
  kind: 'bedPlan',
  tabs: [],
  activeTab: 'home',
  emptyLabel: 'Sans couchage déclaré, le voyageur ne voit pas cette page.',
  data: floors && {
    floors, travellers: floors.length * 2, babies: 0, babyBeds: 0, cotsToPlace: 0, cotsSurplusSentence: null, assignment: null, planChanged: false,
    suggestion: { beds: Object.fromEntries(floors.map((f) => [f.rooms[0].beds[0].id, 2])), cots: {} }, doubleHoldsOne: false, frozen: false, frozenSentence: null, deadline: null, hint: '',
  },
});
const send = (m, lang = 'fr') => act(() => {
  window.dispatchEvent(new MessageEvent('message', { data: { source: MESSAGE_SOURCE, build: BUILD_ID, model: m, lang }, origin: window.location.origin }));
});

afterEach(() => { window.sessionStorage.clear(); });

it('draws the model, sends nothing on « Valider », shows the floor that changed', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  window.sessionStorage.setItem('guestflow-beds-draft', '{"occ":{}}');
  render(<PreviewApp />);
  const one = floor(0, 'RDC', 'Verte');
  send(model([one]));
  await userEvent.click(screen.getByRole('button', { name: 'Lit double, Verte : libre' }));
  send(model([one]), 'en');
  expect(screen.getByRole('button', { name: 'Double bed, Verte: 2 people' })).toBeInTheDocument();
  send(model([one]));
  await userEvent.click(screen.getByRole('button', { name: 'Valider la répartition' }));
  expect(screen.getByRole('button', { name: 'Valider la répartition' })).toBeEnabled();
  expect(fetch).not.toHaveBeenCalled();
  expect(window.sessionStorage.getItem('guestflow-beds-draft')).toBe('{"occ":{}}');

  send(model([one, floor(1, 'Grenier', 'Dortoir')]));
  expect(screen.getByRole('button', { name: 'Lit double, Dortoir : libre' })).toBeInTheDocument();
  send(model(null));
  expect(screen.getByText('Sans couchage déclaré, le voyageur ne voit pas cette page.')).toBeInTheDocument();
  vi.unstubAllGlobals();
});

it('« Proposer une répartition » fills the beds from the model, « Plus de voyageurs » does nothing', async () => {
  render(<PreviewApp />);
  send(model([floor(0, '', 'Verte')]));
  await userEvent.click(screen.getByRole('button', { name: /^Plus de voyageurs/ }));
  expect(screen.getByRole('button', { name: 'Lit double, Verte : libre' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /^Proposer une répartition/ }));
  expect(await screen.findByRole('button', { name: 'Lit double, Verte : 2 personnes' })).toBeInTheDocument();
});

it('opens on the floor just added even when the first one was named by the same change', () => {
  render(<PreviewApp />);
  send(model([floor(0, '', 'Verte')]));
  send(model([floor(0, 'RDC', 'Verte'), floor(1, 'Grenier', 'Dortoir')]));
  expect(screen.getByRole('button', { name: 'Lit double, Dortoir : libre' })).toBeInTheDocument();
});
