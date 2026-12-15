// specs/site/site-outside-resource-booking.md §3.L rules 46-49 — the session's add-ons drawn like the lodging's options: the ungrouped lines always visible, one collapsed group per category from the
// server's `addOnGroups`, a picked line pinned above the fold (focus kept), `alwaysVisible` pinned without counting, no heading, the server's figure under each name.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  BATH, setup, flat, callsTo, pickSlot, resetPage,
} from './wordpressSessionFixtures';

afterEach(resetPage);

const entry = (n, label, category = '', extra = {}) => ({
  articleRef: `option:${n}`, label, maxQty: 3, unitLabel: 'l’unité', linear: true, prices: [650, 1280, 1850].map((cents, i) => ({ qty: i + 1, cents })), category, alwaysVisible: false, ...extra,
});
const ADD_ONS = [
  entry(1, 'Vin', 'Boissons'), entry(2, 'Bougie'), entry(3, 'Planche', 'Restauration'), entry(4, 'Jus', 'Boissons'), entry(5, 'Thé', 'Boissons'), entry(6, 'Cake', 'Restauration', { alwaysVisible: true }),
];
const GROUPS = [
  { category: '', articleRefs: ['option:2'] },
  { category: 'Boissons', articleRefs: ['option:1', 'option:4', 'option:5'] },
  { category: 'Restauration', articleRefs: ['option:3', 'option:6'] },
];
const groups = () => [...document.querySelectorAll('.gf-addons .gf-group')];
const inGroup = (g, sel) => [...g.querySelectorAll(sel)];
const more = (name) => screen.getByLabelText(`Ajouter : ${name}`);

async function open() {
  setup({ resources: [{ ...BATH, addOns: ADD_ONS, addOnGroups: GROUPS }] });
  await screen.findByLabelText('Ajouter : Bougie');
}

test('rule 47 — no heading; ungrouped lines first and visible, then one collapsed group per category in the server\'s order with its toggle', async () => {
  await open();
  expect(document.querySelector('.gf-fold')).toBeNull();
  expect(document.body.textContent).not.toContain('Ajouter à la séance');
  const box = document.querySelector('.gf-addons');
  expect(box.firstElementChild.className).toBe('gf-lines');
  expect(box.firstElementChild.textContent).toContain('Bougie');
  expect(groups().map((g) => g.querySelector('.gf-group-title').textContent)).toEqual(['Boissons', 'Restauration']);
  const [boissons, restauration] = groups();
  expect(boissons.querySelector('.gf-group-head').getAttribute('aria-expanded')).toBe('false');
  expect(boissons.querySelector('.gf-group-toggle').textContent).toBe('Voir les 3 options');
  expect(restauration.querySelector('.gf-group-toggle').textContent).toBe('Voir l’autre');
  expect(inGroup(restauration, '.gf-lines')[0].textContent).toContain('Cake');
  expect(box.lastElementChild.textContent).toBe('Prix TTC, ajoutés au montant de la séance.');
});

test('rule 47 — a group opens and closes by its header and by its toggle', async () => {
  await open();
  const [boissons] = groups();
  fireEvent.click(boissons.querySelector('.gf-group-toggle'));
  expect(boissons.querySelector('.gf-group-body').classList.contains('is-open')).toBe(true);
  expect(boissons.querySelector('.gf-group-toggle').textContent).toBe('Réduire');
  fireEvent.click(boissons.querySelector('.gf-group-head'));
  expect(boissons.querySelector('.gf-group-body').classList.contains('is-open')).toBe(false);
});

test('rule 48 — a picked line moves above the fold at once, the count shows, the focus stays, and the toggle reads « Voir les N autres »', async () => {
  await open();
  const [boissons] = groups();
  const plus = more('Jus');
  plus.focus();
  fireEvent.click(plus);
  const pinned = inGroup(boissons, '.gf-lines')[0];
  expect(pinned.textContent).toContain('Jus');
  expect(boissons.querySelector('.gf-group-count').textContent).toBe('1');
  expect(boissons.querySelector('.gf-group-toggle').textContent).toBe('Voir les 2 autres');
  expect(document.activeElement).toBe(plus);
  fireEvent.click(more('Jus'));
  fireEvent.click(screen.getByLabelText('Retirer : Jus'));
  fireEvent.click(screen.getByLabelText('Retirer : Jus'));
  fireEvent.click(screen.getByLabelText('Retirer : Jus'));
  expect(boissons.querySelector('.gf-group-count').textContent).toBe('');
  expect(boissons.querySelector('.gf-group-toggle').textContent).toBe('Voir les 3 options');
});

test('rule 48 — an alwaysVisible line is pinned from the start without counting', async () => {
  await open();
  const [, restauration] = groups();
  expect(restauration.querySelector('.gf-group-count').textContent).toBe('');
  fireEvent.click(more('Planche'));
  expect(restauration.querySelector('.gf-group-count').textContent).toBe('1');
  expect(restauration.querySelector('.gf-group-toggle').style.display).toBe('none');
});

test('rule 49 — the server\'s figure sits under each name and a pick still reaches the quote', async () => {
  await open();
  const line = (name) => [...document.querySelectorAll('.gf-addon')].find((r) => r.textContent.includes(name));
  expect(flat(line('Vin').querySelector('.gf-line-sub').textContent)).toBe('6,50 € l’unité');
  fireEvent.click(more('Vin'));
  fireEvent.click(more('Vin'));
  expect(flat(line('Vin').querySelector('.gf-line-sub').textContent)).toBe('2 × 6,50 € = 12,80 €');
  expect(line('Vin').classList.contains('is-on')).toBe(true);
  await waitFor(() => expect(document.querySelector('.gf-summary')).toBeTruthy());
});

test('rule 46 — an older server without addOnGroups draws one ungrouped list, no group', async () => {
  setup({ resources: [{ ...BATH, addOns: ADD_ONS }] });
  await screen.findByLabelText('Ajouter : Bougie');
  expect(groups()).toHaveLength(0);
  expect(document.querySelectorAll('.gf-addon')).toHaveLength(6);
});

test('rule 50 — a line taken inside a category is sent as before (articleRef, qty) to the quote, and the recap stays a flat list of the chosen lines', async () => {
  const { calls } = setup({ resources: [{ ...BATH, addOns: ADD_ONS, addOnGroups: GROUPS }] });
  await screen.findByLabelText('Ajouter : Bougie');
  await pickSlot('19:00');
  fireEvent.click(more('Jus'));
  fireEvent.click(more('Jus'));
  fireEvent.click(more('Bougie'));
  await waitFor(() => expect(callsTo(calls, '/sessions/quote').at(-1).body.addOns).toEqual([{ articleRef: 'option:4', qty: 2 }, { articleRef: 'option:2', qty: 1 }]));
  expect(document.querySelector('.gf-summary .gf-group')).toBeNull();
});
