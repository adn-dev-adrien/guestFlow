// specs/design-system/design-system.md §3.3 — a placeholder holds the page height so the scroll does not jump up.
import React from 'react';
import { vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import LoadingState from '../LoadingState';

test('a placeholder holds the page under the reader, restores a clamped scroll, and releases with the last one', async () => {
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 1200 });
  window.dispatchEvent(new Event('scroll'));
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 400 }); // the shorter page clamped it

  const first = render(<LoadingState />);
  const second = render(<LoadingState variant="skeleton" />);
  expect(document.documentElement.style.minHeight).toBe(`${1200 + window.innerHeight}px`);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith(0, 1200);

  first.unmount();
  await new Promise((r) => requestAnimationFrame(r));
  expect(document.documentElement.style.minHeight).not.toBe('');
  second.unmount();
  await waitFor(() => expect(document.documentElement.style.minHeight).toBe(''));
});
