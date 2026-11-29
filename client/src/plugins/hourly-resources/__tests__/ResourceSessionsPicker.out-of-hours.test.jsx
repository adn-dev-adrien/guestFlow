// specs/resources/resource-hourly-scheduling.md rule 19 — a stored session booked before the hours changed keeps showing its stored start, flagged.
import React from 'react';
import { render, screen } from '@testing-library/react';
import ResourceSessionsPicker from '../ResourceSessionsPicker';

const BATH = { openTime: '11:00', closeTime: '22:00', slotDuration: 60, minimumUsageMinutes: 60 };
const STAY = { startDate: '2026-11-13', endDate: '2026-11-16', checkInTime: '16:00', checkOutTime: '10:00' }; // date-literal-ok: a fixed stay for a render test

test('a stored session outside today\'s hours shows its start with a hint, not a blank field', () => {
  render(<ResourceSessionsPicker resource={BATH} sessions={[{ date: '2026-11-14', start: '10:00', end: '11:00' }]} stay={STAY} onSessionsChange={() => {}} />); // date-literal-ok: inside the fixed stay
  expect(screen.getByText('hors des horaires actuels')).toBeTruthy();
  expect(screen.getAllByText('10:00').length).toBeGreaterThan(0);
});

test('a session inside the hours carries no hint', () => {
  render(<ResourceSessionsPicker resource={BATH} sessions={[{ date: '2026-11-14', start: '12:00', end: '13:00' }]} stay={STAY} onSessionsChange={() => {}} />); // date-literal-ok: inside the fixed stay
  expect(screen.queryByText('hors des horaires actuels')).toBeNull();
});

test('a stored session whose END is outside today\'s hours is flagged on « Fin »', () => {
  render(<ResourceSessionsPicker resource={BATH} sessions={[{ date: '2026-11-14', start: '21:00', end: '23:00' }]} stay={STAY} onSessionsChange={() => {}} />); // date-literal-ok: inside the fixed stay
  expect(screen.getAllByText('hors des horaires actuels')).toHaveLength(1);
  expect(screen.getAllByText('23:00').length).toBeGreaterThan(0);
});
