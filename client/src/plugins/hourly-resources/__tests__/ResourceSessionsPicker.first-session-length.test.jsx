// specs/resources/resource-hourly-scheduling.md rule 20 (loop Dec r2 hourly-resources-3) — « Ajouter une séance » proposes the length the server sends
// (`firstSessionMinutes` = the larger of the step and the minimum), so a 120-minute step never posts a one-hour session the server refuses.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import ResourceSessionsPicker from '../ResourceSessionsPicker';

// date-literal-ok: a stay window compared with nothing but its own sessions
const STAY = { startDate: '2026-11-13', endDate: '2026-11-16', checkInTime: '11:00', checkOutTime: '10:00' };

test('a 120-minute step proposes a two-hour session', async () => {
  const onSessionsChange = vi.fn();
  const resource = { openTime: '11:00', closeTime: '22:00', slotDuration: 120, minimumUsageMinutes: 0, firstSessionMinutes: 120 };
  render(<ResourceSessionsPicker resource={resource} sessions={[]} stay={STAY} onSessionsChange={onSessionsChange} />);
  await userEvent.click(screen.getByRole('button', { name: /Ajouter une séance/ }));
  expect(onSessionsChange).toHaveBeenCalledWith([{ date: '2026-11-13', start: '11:00', end: '13:00' }]); // date-literal-ok: the stay's first day
});

test('a minimum above the step proposes the minimum', async () => {
  const onSessionsChange = vi.fn();
  const resource = { openTime: '11:00', closeTime: '22:00', slotDuration: 60, minimumUsageMinutes: 180, firstSessionMinutes: 180 };
  render(<ResourceSessionsPicker resource={resource} sessions={[]} stay={STAY} onSessionsChange={onSessionsChange} />);
  await userEvent.click(screen.getByRole('button', { name: /Ajouter une séance/ }));
  expect(onSessionsChange).toHaveBeenCalledWith([{ date: '2026-11-13', start: '11:00', end: '14:00' }]); // date-literal-ok: the stay's first day
});
