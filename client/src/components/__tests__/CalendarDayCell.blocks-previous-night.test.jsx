// specs/planning/calendar-property-parity.md — the early-arrival day reads the server's `blocksPreviousNight`, never the arrival hour.
import React from 'react';
import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import CalendarDayCell from '../CalendarDayCell';

const handlers = {
  onReservationClick: vi.fn(), onMouseDown: vi.fn(), onMouseEnter: vi.fn(),
  onOpenNote: vi.fn(), onOpenNewReservation: vi.fn(), onDevisClick: vi.fn(),
};
const stay = (over) => ({
  // date-literal-ok: fixture stay
  id: 1, startDate: '2026-11-06', endDate: '2026-11-08', checkInTime: '08:00', checkOutTime: '10:00',
  firstName: 'A', lastName: 'B', platform: 'Booking', platformDisplay: 'Booking', color: '#1B3F8B', textColor: '#FFFFFF', ...over,
});

function title(reservation) {
  return render(
    <ThemeProvider theme={theme}>
      <CalendarDayCell
        day={6} y={2026} m={10} reservations={[reservation]} devisList={[]} closures={[]} selectedProp={1}
        // date-literal-ok: `today` is an injected prop
        publicHolidays={new Set()} today="2026-11-01" cleaningHours={3} inDrag={false} isDragging={false} {...handlers}
      />
    </ThemeProvider>,
  ).container.querySelector('[data-date]').getAttribute('title');
}

test('the night before is drawn blocked when the server says the stay blocks it', () => {
  expect(title(stay({ blocksPreviousNight: 1 }))).toMatch(/Nuit bloquée avant arrivée anticipée/);
});

test('an early arrival hour alone does not block it: the flag is the server\'s', () => {
  expect(title(stay({ blocksPreviousNight: 0 }))).not.toMatch(/Nuit bloquée/);
});
