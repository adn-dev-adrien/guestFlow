// specs/reservations/domain-privatization.md rule 24 (V4) — the sleeping strip is one sentence, the server's `summary`: a success mark when everybody
// sleeps, an error mark with « toucher pour régler » otherwise; a tap scrolls to the plan; the reason of a refused save sits under it; nothing without a
// composition or an answer.
import React from 'react';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

import PrivatizationSleepingCounter from '../PrivatizationSleepingCounter';
import { publishPreview, resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const OK = { ok: true, text: '14 personnes, toutes couchées · 2 logements occupés (+ 1 appoint)' };
const GAP = { ok: false, text: '3 personnes sans couchage' };

const show = (props = {}) => render(
  <ThemeProvider theme={theme}>
    <PrivatizationSleepingCounter pluginDrafts={{ [ID]: { plugin: ID } }} placementAnchorId="placement-anchor" {...props} />
  </ThemeProvider>,
);
const answer = (data) => act(() => publishPreview({ data, pending: false, failed: false }));

beforeEach(() => resetPreview());

test('draws nothing without a composition, nor before the server has answered', () => {
  const { container, unmount } = show({ pluginDrafts: {} });
  answer({ summary: OK });
  expect(container.textContent).toBe('');
  unmount();

  resetPreview();
  const second = show();
  expect(second.container.textContent).toBe('');
});

test('the sentence is the server\'s, word for word, with no « toucher pour régler » when everybody sleeps', () => {
  show();
  answer({ summary: OK });
  const strip = screen.getByRole('button', { name: OK.text });
  expect(strip).toHaveTextContent(OK.text);
  expect(strip).not.toHaveTextContent('toucher pour régler');
});

test('a gap reads as the server worded it, then « toucher pour régler »; the strip follows a new answer', () => {
  show();
  answer({ summary: GAP });
  expect(screen.getByRole('button', { name: '3 personnes sans couchage · toucher pour régler' })).toHaveTextContent('3 personnes sans couchage · toucher pour régler');
  answer({ summary: OK });
  expect(screen.getByRole('button', { name: OK.text })).toBeInTheDocument();
});

test('a tap scrolls to the plan, gently', () => {
  const target = document.createElement('div');
  target.id = 'placement-anchor';
  target.scrollIntoView = vi.fn();
  document.body.appendChild(target);
  try {
    show();
    answer({ summary: GAP });
    fireEvent.click(screen.getByRole('button'));
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
  } finally {
    target.remove();
  }
});

test('the reason of a refused save sits under the sentence', () => {
  show({ refusal: { code: 'UNPLACED', field: 'placement', message: '1 enfant sans couchage' } });
  answer({ summary: OK });
  expect(screen.getByRole('alert')).toHaveTextContent('1 enfant sans couchage');
});
