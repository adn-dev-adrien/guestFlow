// specs/linen/laundry-inline-quantities.md §3 rules 2, 5, 6, 10 and §6 — the Planning card edits the quantities in place:
// autosave after a pause, merged pending types, one request at a time, rollback on failure, flush on « Terminer » and on leaving.
import React from 'react';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, vi } from 'vitest';

const showError = vi.fn();
const setLaundryDropOff = vi.fn();
const addLaundrySkip = vi.fn();
vi.mock('../../sdk', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { addLaundrySkip: (...args) => addLaundrySkip(...args), setLaundryDropOff: (...args) => setLaundryDropOff(...args) },
  useAuth: () => ({ user: { role: 'admin' } }),
  useToast: () => ({ showError }),
}));

import PlanningLaundryCard from '../PlanningLaundryCard';

const DATE = '2026-06-16'; // date-literal-ok: an opaque key here, nothing compares it with today

const ZERO = { singleBeds: 0, doubleBeds: 0, babyBeds: 0, largeTowels: 0, mediumTowels: 0, smallTowels: 0, bathMats: 0 };
const SIX = ['singleBeds', 'doubleBeds', 'babyBeds', 'largeTowels', 'mediumTowels', 'smallTowels'];
const entry = (over = {}) => ({
  kind: 'regular',
  isSkipped: false,
  dropOff: { ...ZERO, doubleBeds: 3, largeTowels: 8, incomplete: [] },
  dropOffComputed: { ...ZERO, doubleBeds: 3, largeTowels: 8 },
  editableTypes: SIX,
  pickUp: { ...ZERO, fromTrips: [] },
  stillAtLaundry: [],
  inventoryAfter: null,
  manualAddition: null,
  extraTrip: null,
  leftAtLaundry: null,
  ...over,
});

const flushPromises = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Modifier les quantités' }));
const row = (label) => screen.getByRole('group', { name: label });
const plus = (label) => fireEvent.click(within(row(label)).getByRole('button', { name: `Augmenter ${label.toLowerCase()}` }));

// What the server answers: the figures of `entry()` with the targets sent.
const answerTo = (counts) => {
  const { incomplete, ...computed } = entry().dropOff;
  const sent = Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v === null ? computed[k] : v]));
  return { dropOff: { ...computed, ...sent }, dropOffComputed: computed, manualAddition: null };
};

let reload;
const draw = (props = {}) => render(
  <MemoryRouter><PlanningLaundryCard date={DATE} entry={entry()} reload={reload} {...props} /></MemoryRouter>,
);

beforeEach(() => {
  vi.useFakeTimers();
  showError.mockReset();
  setLaundryDropOff.mockReset();
  setLaundryDropOff.mockImplementation(async (_date, counts) => answerTo(counts));
  addLaundrySkip.mockReset();
  reload = vi.fn().mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

test('rule 2: the card reads its items, the pencil shows every type and the check closes the editing', () => {
  draw();
  expect(screen.queryByRole('group', { name: 'Simple' })).toBeNull();
  open();
  expect(row('Simple')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Terminer' }));
  expect(screen.queryByRole('group', { name: 'Simple' })).toBeNull();
});

test('rule 5: the figure moves at once and is sent after a pause, the touched types only, merged', async () => {
  draw();
  open();
  plus('Double');
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('4');
  plus('Double');
  plus('Simple');
  expect(setLaundryDropOff).not.toHaveBeenCalled();
  await advance(499);
  expect(setLaundryDropOff).not.toHaveBeenCalled();
  await advance(2);
  expect(setLaundryDropOff).toHaveBeenCalledTimes(1);
  expect(setLaundryDropOff).toHaveBeenCalledWith(DATE, { doubleBeds: 5, singleBeds: 1 });
  await flushPromises();
  expect(reload).toHaveBeenCalledTimes(1);
});

test('the figure typed stays shown until the server card takes over, with no step back to the old figure', async () => {
  let release;
  reload = vi.fn(() => new Promise((resolve) => { release = resolve; }));
  const view = draw();
  open();
  plus('Double');
  await advance(600);
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('4');
  view.rerender(<MemoryRouter><PlanningLaundryCard date={DATE} entry={entry({ dropOff: { ...ZERO, doubleBeds: 4, largeTowels: 8, incomplete: [] } })} reload={reload} /></MemoryRouter>);
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('4');
  await act(async () => { release(); });
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('4');
});

test('never two requests in flight: input typed during a save is sent once the first answer is in, and is not overwritten by it', async () => {
  let answer;
  setLaundryDropOff
    .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }))
    .mockImplementationOnce(() => new Promise(() => {}));
  draw();
  open();
  plus('Double');
  await advance(600);
  expect(setLaundryDropOff).toHaveBeenCalledTimes(1);
  plus('Double');
  await advance(600);
  expect(setLaundryDropOff).toHaveBeenCalledTimes(1);
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('5');
  await act(async () => { answer(answerTo({ doubleBeds: 4 })); });
  await flushPromises();
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('5');
  expect(setLaundryDropOff).toHaveBeenCalledTimes(2);
  expect(setLaundryDropOff).toHaveBeenLastCalledWith(DATE, { doubleBeds: 5 });
});

test('a failed save puts the server figures back and says so', async () => {
  setLaundryDropOff.mockRejectedValueOnce(new Error('boom'));
  draw();
  open();
  plus('Double');
  await advance(600);
  await flushPromises();
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('3');
  expect(showError).toHaveBeenCalledWith(expect.stringContaining('Impossible d\'enregistrer les quantités'));
  expect(reload).toHaveBeenCalledTimes(1);
});

test('« Terminer » sends what is pending without waiting for the pause', async () => {
  draw();
  open();
  plus('Double');
  fireEvent.click(screen.getByRole('button', { name: 'Terminer' }));
  await flushPromises();
  expect(setLaundryDropOff).toHaveBeenCalledWith(DATE, { doubleBeds: 4 });
});

test('leaving the card sends what is pending', async () => {
  const view = draw();
  open();
  plus('Double');
  view.unmount();
  await flushPromises();
  expect(setLaundryDropOff).toHaveBeenCalledWith(DATE, { doubleBeds: 4 });
});

test('rule 6: a changed line says « prévu » and « Revenir au calcul » sends null for that type', async () => {
  draw({ entry: entry({ dropOff: { ...ZERO, doubleBeds: 5, largeTowels: 8, incomplete: [] }, manualAddition: { ...ZERO, doubleBeds: 2 } }) });
  open();
  expect(row('Double')).toHaveTextContent('prévu : 3');
  fireEvent.click(within(row('Double')).getByRole('button', { name: 'Double : revenir au calcul' }));
  expect(within(row('Double')).getByRole('textbox', { name: 'Double' })).toHaveValue('3');
  await advance(600);
  expect(setLaundryDropOff).toHaveBeenCalledWith(DATE, { doubleBeds: null });
});

test('rule 10: a skipped trip has no pencil; an extra trip has both its own pencil and the quantities one', () => {
  const skipped = draw({ entry: entry({ isSkipped: true }) });
  expect(screen.queryByRole('button', { name: 'Modifier les quantités' })).toBeNull();
  skipped.unmount();
  draw({ entry: entry({ kind: 'extra', extraTrip: { pickUpAll: true, pickUp: {} } }) });
  expect(screen.getByRole('button', { name: 'Modifier les quantités' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Modifier le voyage exceptionnel' })).toBeInTheDocument();
});

test('a reload that tells nothing: the saved figure stays and the next click starts from it', async () => {
  reload = vi.fn();
  setLaundryDropOff.mockResolvedValue({
    dropOff: { ...ZERO, doubleBeds: 5, largeTowels: 8 }, dropOffComputed: { ...ZERO, doubleBeds: 3, largeTowels: 8 }, manualAddition: { ...ZERO, doubleBeds: 2 },
  });
  draw();
  open();
  plus('Double');
  plus('Double');
  await advance(600);
  expect(within(row('Double')).getByRole('textbox')).toHaveValue('5');
  expect(row('Double')).toHaveTextContent('prévu : 3');
  plus('Double');
  await advance(600);
  expect(setLaundryDropOff).toHaveBeenLastCalledWith(DATE, { doubleBeds: 6 });
});

test('focusing a figure and leaving it sends nothing, nor does a decimal', async () => {
  draw();
  open();
  const field = within(row('Double')).getByRole('textbox');
  fireEvent.focus(field);
  fireEvent.blur(field);
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: '2,5' } });
  fireEvent.blur(field);
  await advance(600);
  expect(setLaundryDropOff).not.toHaveBeenCalled();
  expect(field).toHaveValue('3');
});

test('an arrow key steps the figure and leaving the field keeps it', async () => {
  draw();
  open();
  const field = within(row('Double')).getByRole('textbox');
  fireEvent.focus(field);
  fireEvent.keyDown(field, { key: 'ArrowUp' });
  expect(field).toHaveValue('4');
  fireEvent.blur(field);
  await advance(600);
  expect(setLaundryDropOff).toHaveBeenCalledWith(DATE, { doubleBeds: 4 });
});

test('a failed save keeps and sends the types changed meanwhile', async () => {
  let refuse;
  setLaundryDropOff.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
  draw();
  open();
  plus('Double');
  await advance(600);
  plus('Grande');
  await act(async () => { refuse(new Error('boom')); });
  await flushPromises();
  expect(setLaundryDropOff).toHaveBeenLastCalledWith(DATE, { largeTowels: 9 });
});

test('skipping the trip waits for the save under way, and stops when it is refused', async () => {
  let refuse;
  setLaundryDropOff.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }));
  draw();
  open();
  plus('Double');
  await advance(600);
  fireEvent.click(screen.getByRole('button', { name: 'Marquer ce voyage blanchisserie comme non réalisé' }));
  await flushPromises();
  expect(addLaundrySkip).not.toHaveBeenCalled();
  await act(async () => { refuse(new Error('boom')); });
  await flushPromises();
  expect(addLaundrySkip).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Terminer' })).toBeInTheDocument();
});
