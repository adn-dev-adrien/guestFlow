// specs/resources/resource-hourly-scheduling.md rule 21 (loop Dec2 hourly-resources-b2) — a stored session reads its own hours in « Début » and « Fin » even when they are not on the
// grid (chained start, hours or step changed since); the server's flag says « enchaîne » / « hors grille »; an untouched render posts nothing.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceSessionsPicker from '../ResourceSessionsPicker';

// date-literal-ok: a stay window compared with nothing but its own sessions
const STAY = { startDate: '2027-01-15', endDate: '2027-01-18', checkInTime: '16:00', checkOutTime: '10:00' }; // date-literal-ok: compared with nothing but its own sessions
const RESOURCE = { openTime: '08:00', closeTime: '23:00', slotDuration: 60, minimumUsageMinutes: 60, firstSessionMinutes: 60 };
const texts = () => screen.getAllByRole('combobox').map((c) => c.textContent.replace(/​/g, '').trim());

test('a stored chained session reads 17:15 and 18:15, flagged « enchaîne », never blank', () => {
  const onSessionsChange = vi.fn();
  const sessions = [{ date: '2027-01-16', start: '16:00', end: '17:00' }, { date: '2027-01-16', start: '17:15', end: '18:15' }]; // date-literal-ok: compared with nothing but its own sessions
  render(<ResourceSessionsPicker resource={RESOURCE} sessions={sessions} sessionPlacements={{ '2027-01-16|17:15|18:15': 'chained' }} stay={STAY} onSessionsChange={onSessionsChange} />); // date-literal-ok: compared with nothing but its own sessions
  const [, start1, end1, , start2, end2] = texts();
  expect([start1, end1]).toEqual(['16:00', '17:00']);
  expect(start2).toBe('17:15 · enchaîne');
  expect(end2).toBe('18:15');
  expect(onSessionsChange).not.toHaveBeenCalled();
});

test('a stored session left off the grid by a step change reads its hours, flagged « hors grille »', () => {
  const sessions = [{ date: '2027-01-16', start: '10:30', end: '11:30' }]; // date-literal-ok: compared with nothing but its own sessions
  render(<ResourceSessionsPicker resource={{ ...RESOURCE, slotDuration: 90, minimumUsageMinutes: 0, firstSessionMinutes: 90 }} sessions={sessions} sessionPlacements={{ '2027-01-16|10:30|11:30': 'offGrid' }} stay={STAY} onSessionsChange={vi.fn()} />); // date-literal-ok: compared with nothing but its own sessions
  const [, start, end] = texts();
  expect(start).toBe('10:30 · hors grille');
  expect(end).toBe('11:30');
});

test('an end beyond a lowered closing time still reads as stored', () => {
  render(<ResourceSessionsPicker resource={{ ...RESOURCE, closeTime: '18:00' }} sessions={[{ date: '2027-01-16', start: '17:00', end: '19:00' }]} stay={STAY} onSessionsChange={vi.fn()} />); // date-literal-ok: compared with nothing but its own sessions
  expect(texts()[2]).toBe('19:00');
});
