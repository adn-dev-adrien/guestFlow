// specs/guest-app/guest-app-estate-map.md rule 9 — the full-screen photos turn with the arrow keys and the buttons, not only by a swipe.
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import PhotoViewer from '../components/PhotoViewer';

const items = ['a', 'b', 'c'].map((name) => ({ image: { url: `/${name}.jpg` }, title: name }));

test('the arrow keys and the buttons turn one photo at a time', () => {
  render(<PhotoViewer items={items} start={0} onClose={() => {}} />);
  const strip = document.querySelector('.viewer-strip');
  Object.defineProperty(strip, 'clientWidth', { value: 300 });
  strip.scrollTo = vi.fn(({ left }) => { strip.scrollLeft = left; });
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' });
  expect(strip.scrollLeft).toBe(300);
  fireEvent.click(screen.getByRole('button', { name: /suivante|next/i }));
  expect(strip.scrollLeft).toBe(600);
  fireEvent.click(screen.getByRole('button', { name: /précédente|previous/i }));
  expect(strip.scrollLeft).toBe(300);
});

test('a single photo has no turning button', () => {
  render(<PhotoViewer items={items.slice(0, 1)} onClose={() => {}} />);
  expect(screen.queryByRole('button', { name: /suivante|next/i })).toBeNull();
});
