// specs/resources/outside-booking-fiche-page.md rule 24 — turnover tiles on the session strip.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { describe, expect, it, vi } from 'vitest';
import MiniPlanningStrip from '../../MiniPlanningStrip';

const OTHER = { key: '20:00', hour: '20h', minute: '00', turnover: true, turnoverLabel: 'remise en état', turnoverRefused: true };
const OWN = { key: '18:00', hour: '18h', minute: '00', turnover: true, turnoverLabel: 'remise en état de la séance' };
const FREE = { key: '17:00', hour: '17h', minute: '00' };

function renderStrip(tiles) {
  const onTileClick = vi.fn();
  render(
    <ThemeProvider theme={createTheme()}>
      <MiniPlanningStrip tiles={tiles} onTileClick={onTileClick} title="Mercredi" onPrev={vi.fn()} onNext={vi.fn()} onRecenter={vi.fn()} />
    </ThemeProvider>,
  );
  return onTileClick;
}

describe('MiniPlanningStrip — turnover tiles', () => {
  it('disables a refused turnover tile and names it « remise en état »', () => {
    renderStrip([FREE, OTHER]);
    const tile = screen.getByRole('button', { name: '20h 00 (remise en état)' });
    expect(tile.disabled).toBe(true);
    expect(tile.title).toBe('remise en état');
  });

  it('keeps the session’s own turnover tile clickable', async () => {
    const onTileClick = renderStrip([FREE, OWN]);
    const tile = screen.getByRole('button', { name: '18h 00 (remise en état de la séance)' });
    expect(tile.disabled).toBe(false);
    await userEvent.click(tile);
    expect(onTileClick).toHaveBeenCalledWith('18:00');
  });

  it('shows the « Remise en état » legend only when a turnover tile exists', () => {
    renderStrip([FREE]);
    expect(screen.getByText('Déjà réservé')).toBeTruthy();
    expect(screen.queryByText('Remise en état')).toBeNull();
  });

  it('lists « Remise en état » in the legend when a turnover tile shows', () => {
    renderStrip([FREE, OTHER]);
    expect(screen.getByText('Remise en état')).toBeTruthy();
  });
});
