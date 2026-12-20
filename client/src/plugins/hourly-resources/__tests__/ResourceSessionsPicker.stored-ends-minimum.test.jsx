// specs/resources/resource-hourly-scheduling.md rule 21 (reading 2026-12-09, loop Dec2 round 2 hourly-resources-c1 / c4) — a stored session below a minimum raised since is not painted invalid
// (only a moved one is), and a chained session's « Fin » list offers start + whole steps (19:15, 20:15…), so it can be lengthened from the fiche.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import ResourceSessionsPicker from '../ResourceSessionsPicker';

// date-literal-ok: a stay window compared with nothing but its own sessions
const STAY = { startDate: '2027-01-15', endDate: '2027-01-18', checkInTime: '16:00', checkOutTime: '10:00' }; // date-literal-ok: compared with nothing but its own sessions
const RESOURCE = { openTime: '08:00', closeTime: '23:00', slotDuration: 60, minimumUsageMinutes: 60, firstSessionMinutes: 60 };

test('a chained 17:15 session offers 18:15, 19:15, 20:15 as ends and refuses the grid ends the server refuses', async () => {
  const sessions = [{ date: '2027-01-16', start: '16:00', end: '17:00' }, { date: '2027-01-16', start: '17:15', end: '18:15' }]; // date-literal-ok: compared with nothing but its own sessions
  render(<ResourceSessionsPicker resource={RESOURCE} sessions={sessions} sessionPlacements={{ '2027-01-16|17:15|18:15': 'chained' }} storedSessions={sessions} stay={STAY} onSessionsChange={vi.fn()} />); // date-literal-ok: compared with nothing but its own sessions
  const ends = screen.getAllByRole('combobox')[5];
  await userEvent.click(ends);
  const list = within(screen.getByRole('listbox'));
  expect(list.getByRole('option', { name: '19:15' })).not.toHaveAttribute('aria-disabled', 'true');
  expect(list.getByRole('option', { name: '20:15' })).not.toHaveAttribute('aria-disabled', 'true');
  expect(list.getByRole('option', { name: '19:00' })).toHaveAttribute('aria-disabled', 'true');
});

test('a stored 60 min session under a minimum raised to 120 is not painted invalid; a new one is', () => {
  const sessions = [{ date: '2027-01-16', start: '16:00', end: '17:00' }]; // date-literal-ok: compared with nothing but its own sessions
  const resource = { ...RESOURCE, minimumUsageMinutes: 120, firstSessionMinutes: 120 };
  const { rerender } = render(<ResourceSessionsPicker resource={resource} sessions={sessions} storedSessions={sessions} stay={STAY} onSessionsChange={vi.fn()} />);
  expect(screen.queryByText(/min\./)).toBeNull();
  rerender(<ResourceSessionsPicker resource={resource} sessions={sessions} storedSessions={[]} stay={STAY} onSessionsChange={vi.fn()} />);
  expect(screen.getByText('min. 2 h')).toBeInTheDocument();
});
