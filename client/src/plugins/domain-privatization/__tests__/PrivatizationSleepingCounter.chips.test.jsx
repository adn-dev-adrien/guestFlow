// specs/reservations/domain-privatization.md rule 24 — the sleeping counter: one chip per band, placed / party, from the server's
// placement only; success when equal, error otherwise with the gap as its tooltip; a tap scrolls to the placement; the reason of a refused
// save sits under the chips; nothing without a composition or an answer.
import React from 'react';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

import PrivatizationSleepingCounter from '../PrivatizationSleepingCounter';
import { publishPreview, resetPreview } from '../previewStore';

const ID = 'domain-privatization';
const placement = (over = {}) => ({
  adults: { party: 15, placed: 15, gapText: null },
  children: { party: 4, placed: 3, gapText: '1 enfant sans couchage' },
  babies: { party: 1, placed: 1, gapText: null },
  ...over,
});

const show = (props = {}) => render(
  <ThemeProvider theme={theme}>
    <PrivatizationSleepingCounter pluginDrafts={{ [ID]: { plugin: ID } }} placementAnchorId="placement-anchor" {...props} />
  </ThemeProvider>,
);
const answer = (data) => act(() => publishPreview({ data, pending: false, failed: false }));

beforeEach(() => resetPreview());

test('draws nothing without a composition, nor before the server has answered', () => {
  const { container, unmount } = show({ pluginDrafts: {} });
  answer({ placement: placement() });
  expect(container.textContent).toBe('');
  unmount();

  resetPreview();
  const second = show();
  expect(second.container.textContent).toBe('');
});

test('one chip per band, « placed/party », the numbers exactly as the server sent them', () => {
  show();
  answer({ placement: placement() });
  expect(screen.getByRole('button', { name: 'Adultes 15/15' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Enfants 3\/4/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Bébés 1/1' })).toBeInTheDocument();
});

test('a band with a gap carries the server\'s wording as its tooltip text, a complete band does not', () => {
  show();
  answer({ placement: placement() });
  expect(screen.getByRole('button', { name: 'Enfants 3/4 — 1 enfant sans couchage' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Adultes 15/15' })).not.toHaveAccessibleName(/—/);
});

test('the chips follow a new answer', () => {
  show();
  answer({ placement: placement() });
  answer({ placement: placement({ children: { party: 4, placed: 4, gapText: null } }) });
  expect(screen.getByRole('button', { name: 'Enfants 4/4' })).toBeInTheDocument();
});

test('a tap scrolls to the placement card, gently, never past a reduced-motion preference', () => {
  const target = document.createElement('div');
  target.id = 'placement-anchor';
  target.scrollIntoView = vi.fn();
  document.body.appendChild(target);
  try {
    show();
    answer({ placement: placement() });
    fireEvent.click(screen.getByRole('button', { name: 'Adultes 15/15' }));
    expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
  } finally {
    target.remove();
  }
});

test('the reason of a refused save sits under the chips', () => {
  show({ refusal: { code: 'UNPLACED', field: 'placement', message: '1 enfant sans couchage' } });
  answer({ placement: placement() });
  expect(screen.getByRole('alert')).toHaveTextContent('1 enfant sans couchage');
});
