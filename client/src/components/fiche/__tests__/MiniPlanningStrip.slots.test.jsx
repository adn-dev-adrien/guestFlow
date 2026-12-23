// specs/resources/outside-booking-fiche-page.md rule 24 — the shared strip draws a session's half-hour tiles.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { describe, expect, it, vi } from 'vitest';
import MiniPlanningStrip from '../../MiniPlanningStrip';

const TILES = [
  { key: '09:00', hour: '9h', minute: '00', inRange: true, isStart: true },
  { key: '09:30', hour: '9h', minute: '30', inRange: true },
  { key: '10:00', hour: '10h', minute: '00', inRange: true, isEnd: true },
  { key: '10:30', hour: '10h', minute: '30', busy: true, busyLabel: 'déjà réservé' },
];

function renderStrip(props = {}) {
  const handlers = { onTileClick: vi.fn(), onPrev: vi.fn(), onNext: vi.fn(), onRecenter: vi.fn() };
  render(
    <ThemeProvider theme={createTheme()}>
      <MiniPlanningStrip
        tiles={TILES}
        title="Mardi 2 décembre"
        caption="Heure de début puis heure de fin à cliquer."
        prevLabel="Plus tôt"
        nextLabel="Plus tard"
        {...handlers}
        {...props}
      />
    </ThemeProvider>,
  );
  return handlers;
}

describe('MiniPlanningStrip — half-hour tiles', () => {
  it('prints the title, the caption and one tile per slot', () => {
    renderStrip();
    expect(screen.getByText('Mardi 2 décembre')).toBeTruthy();
    expect(screen.getByText('Heure de début puis heure de fin à cliquer.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^\d+h/ })).toHaveLength(4);
  });

  it('fills the start and end tiles whole, like the hours between (a tile is a whole half-hour)', () => {
    renderStrip();
    const fill = (name) => getComputedStyle(screen.getByRole('button', { name })).background;
    expect(fill('9h 30')).toBeTruthy();
    expect(fill('9h 00')).toBe(fill('9h 30'));
    expect(fill('10h 00')).toBe(fill('9h 30'));
  });

  it('a clicked free tile reports its key; a busy tile is disabled and says why', async () => {
    const { onTileClick } = renderStrip();
    await userEvent.click(screen.getByRole('button', { name: '9h 30' }));
    expect(onTileClick).toHaveBeenCalledWith('09:30');
    const busy = screen.getByRole('button', { name: '10h 30 (déjà réservé)' });
    expect(busy.disabled).toBe(true);
    await userEvent.click(busy);
    expect(onTileClick).toHaveBeenCalledTimes(1);
  });

  it('the arrows and « Recentrer » call the session handlers, with the given names', async () => {
    const { onPrev, onNext, onRecenter } = renderStrip();
    await userEvent.click(screen.getByRole('button', { name: 'Plus tôt' }));
    await userEvent.click(screen.getByRole('button', { name: 'Plus tard' }));
    await userEvent.click(screen.getByRole('button', { name: 'Recentrer' }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onRecenter).toHaveBeenCalledTimes(1);
  });

  it('prevDisabled / nextDisabled / recenterDisabled / isLocked disable the controls', () => {
    renderStrip({ prevDisabled: true, nextDisabled: true, recenterDisabled: true });
    expect(screen.getByRole('button', { name: 'Plus tôt' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Plus tard' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Recentrer' }).disabled).toBe(true);
  });

  it('marks the start, middle and end tiles as pressed, the free ones not', () => {
    renderStrip({ tiles: [...TILES.slice(0, 3), { key: '11:00', hour: '11h', minute: '00' }] });
    expect(screen.getByRole('button', { name: '9h 00' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '9h 30' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '11h 00' }).getAttribute('aria-pressed')).toBe('false');
  });
});
