// specs/design-system/design-system.md §3.3 — a placeholder holds the page height so the scroll does not jump up.
import React from 'react';
import { vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import LoadingState from '../LoadingState';

const setScroll = (y) => Object.defineProperty(window, 'scrollY', { configurable: true, value: y });
const setPageHeight = (h) => Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: h });
const noteScroll = (y) => { setScroll(y); window.dispatchEvent(new Event('scroll')); };

let scrollTo;
beforeEach(() => { scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); document.documentElement.style.minHeight = ''; });

test('a scroll the shorter page clamped is given back, held, and released with the last placeholder', async () => {
  noteScroll(1200);
  setScroll(400); // the browser pinned it to the bottom of the shorter page
  setPageHeight(400 + window.innerHeight);

  const first = render(<LoadingState />);
  const second = render(<LoadingState variant="skeleton" />);
  expect(document.documentElement.style.minHeight).toBe(`${1200 + window.innerHeight}px`);
  expect(scrollTo).toHaveBeenCalledWith(0, 1200);

  first.unmount();
  await new Promise((r) => requestAnimationFrame(r));
  expect(document.documentElement.style.minHeight).not.toBe('');
  second.unmount();
  await waitFor(() => expect(document.documentElement.style.minHeight).toBe(''));
});

test('a scroll the app moved itself (to the top, or anywhere above the bottom) is left alone', () => {
  noteScroll(1200);
  setScroll(0); // e.g. ScrollToTop, the page still taller than the screen
  setPageHeight(3000);
  render(<LoadingState />);
  expect(scrollTo).not.toHaveBeenCalled();
  expect(document.documentElement.style.minHeight).toBe('');
});
