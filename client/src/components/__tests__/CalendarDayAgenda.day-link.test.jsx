import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import CalendarDayAgenda from '../CalendarDayAgenda';

// specs/planning/planning-two-views.md rule 6 — the day title of the phone agenda opens that day in « À faire ».

function agenda(onOpenDay) {
  render(
    <ThemeProvider theme={theme}>
      <CalendarDayAgenda
        year={2026} month={9} today="2026-10-15" selectedProp={1} stays={[]} closures={[]} devisList={[]} // date-literal-ok: the clock is injected, nothing compares with the real today
        calendarNotes={{}} publicHolidays={new Set()} onReservationClick={vi.fn()} onDevisClick={vi.fn()}
        onOpenNewReservation={vi.fn()} onOpenNote={vi.fn()} dayHref={(d) => `/planning?date=${d}&logement=1`} onOpenDay={onOpenDay}
      />
    </ThemeProvider>,
  );
}

test('the day title is a link to the day, keeping the filter', () => {
  const onOpenDay = vi.fn();
  agenda(onOpenDay);
  const link = document.querySelector('[data-day-link="2026-10-20"]'); // date-literal-ok: the clock is injected, nothing compares with the real today
  expect(link).toHaveAttribute('href', '/planning?date=2026-10-20&logement=1');
  fireEvent.click(link);
  expect(onOpenDay).toHaveBeenCalledWith('2026-10-20'); // date-literal-ok: the clock is injected, nothing compares with the real today
});

test('a modified click leaves the browser to open the address', () => {
  const onOpenDay = vi.fn();
  agenda(onOpenDay);
  fireEvent.click(document.querySelector('[data-day-link="2026-10-20"]'), { ctrlKey: true }); // date-literal-ok: the clock is injected, nothing compares with the real today
  expect(onOpenDay).not.toHaveBeenCalled();
});

test('the note button of the row is still there', () => {
  agenda(vi.fn());
  expect(screen.getAllByLabelText(/^Note du/).length).toBe(31);
});
