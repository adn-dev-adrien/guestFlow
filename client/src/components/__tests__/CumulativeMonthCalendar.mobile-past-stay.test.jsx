// specs/planning/cumulative-month-calendar.md rule 8bis (fixed 2026-12-07) — on the phone list, the row of a stay that is
// over (`past`, server-decided: calendar-property-parity.md rule 36) fades; a stay still running stays solid.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';

vi.mock('@mui/material', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useMediaQuery: () => true };
});
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getCalendar: vi.fn() } }));
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));

import { calendarApi } from '../../services/calendarApi';
import CumulativeMonthCalendar from '../CumulativeMonthCalendar';

function isoDay(offset) {
  const n = new Date();
  n.setDate(n.getDate() + offset);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

describe('CumulativeMonthCalendar — a past stay fades on the phone', () => {
  it('fades the row of a past stay, not the one of a stay still running', async () => {
    const today = isoDay(0);
    const stay = (id, label, past) => ({
      id, startDate: today, endDate: today, platform: 'Airbnb', platformDisplay: 'Airbnb', propertyName: 'Granja', label,
      color: '#C93848', textColor: '#FFFFFF', past,
    });
    calendarApi.getCalendar.mockResolvedValue({ from: today, to: today, today, closures: [], stays: [stay(1, 'Aline Olivry', true), stay(2, 'Marie Martin', false)] });
    const { container } = render(<CumulativeMonthCalendar onReservationClick={() => {}} />);
    await waitFor(() => expect(container.textContent).toMatch(/Marie Martin/));
    const rowOf = (name) => [...container.querySelectorAll('[data-agenda-row="true"]')].find((el) => el.textContent.includes(name));
    expect(rowOf('Aline Olivry').getAttribute('data-past')).toBe('true');
    expect(getComputedStyle(rowOf('Aline Olivry')).opacity).toBe('0.55');
    expect(rowOf('Marie Martin').getAttribute('data-past')).toBeNull();
    expect(getComputedStyle(rowOf('Marie Martin')).opacity).toBe('1');
  });
});
