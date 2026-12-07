// specs/reservations/multi-property-stays.md rule 33 — a stepper of the composed fiche stays under the pointer: when content appears above
// it after a commit, the page scrolls by the distance the field moved; the operator's own scroll ends the hold.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import QuantityField from '../../components/QuantityField';

let frames = [];
let nextId = 0;
let now = 0;
let top = 500;

beforeEach(() => {
  frames = [];
  now = 0;
  top = 500;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { nextId += 1; frames.push({ id: nextId, cb }); return nextId; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames = frames.filter((f) => f.id !== id); });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  window.scrollBy = vi.fn((x, y) => { top -= y; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top, left: 0, right: 0, bottom: top + 40, width: 0, height: 40 }));
});

afterEach(() => { vi.restoreAllMocks(); });

const flush = (ms = 16) => {
  now += ms;
  const run = frames;
  frames = [];
  run.forEach((f) => f.cb(now));
};

const field = (props = {}) => render(<QuantityField label="Lits doubles" value={3} min={0} onCommit={() => {}} {...props} />);

test('rule 33 — content appearing above the field after a stepper click scrolls the page by the same distance', () => {
  field({ keepInPlace: true });
  fireEvent.click(screen.getByRole('button', { name: 'Diminuer' }));
  flush();
  top += 176;
  flush();
  expect(window.scrollBy).toHaveBeenCalledWith(0, 176);
  expect(top).toBe(500);
});

test('rule 33 — the hold lasts while the server answers (past the first second) and ends once the layout is quiet', () => {
  field({ keepInPlace: true });
  fireEvent.click(screen.getByRole('button', { name: 'Augmenter' }));
  flush(900);
  top += 24;
  flush();
  expect(window.scrollBy).toHaveBeenCalledWith(0, 24);
  flush(1600);
  flush();
  expect(frames).toHaveLength(0);
});

test('rule 33 — the operator\'s own scroll ends the hold: the page never fights the hand', () => {
  field({ keepInPlace: true });
  fireEvent.click(screen.getByRole('button', { name: 'Diminuer' }));
  flush();
  fireEvent.wheel(window);
  top += 100;
  flush();
  expect(window.scrollBy).not.toHaveBeenCalled();
});

test('rule 33 — a field without keepInPlace never scrolls the page', () => {
  field();
  fireEvent.click(screen.getByRole('button', { name: 'Diminuer' }));
  top += 176;
  flush();
  expect(window.scrollBy).not.toHaveBeenCalled();
});
