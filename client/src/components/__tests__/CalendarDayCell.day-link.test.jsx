// specs/planning/planning-two-views.md rules 6, 7 — the day number links to the day in « À faire »; the note has its own labelled button.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import CalendarDayCell from '../CalendarDayCell';

const handlers = { onReservationClick: vi.fn(), onMouseDown: vi.fn(), onMouseEnter: vi.fn(), onOpenNote: vi.fn(), onOpenNewReservation: vi.fn(), onDevisClick: vi.fn() };

function cell(extra = {}) {
  return render(
    <ThemeProvider theme={theme}>
      <CalendarDayCell
        day={7} y={2026} m={10} reservations={[]} devisList={[]} closures={[]} selectedProp={1}
        // date-literal-ok: `today` is an injected prop
        publicHolidays={new Set()} today="2026-11-12" cleaningHours={3} inDrag={false} isDragging={false} {...handlers} {...extra}
      />
    </ThemeProvider>,
  );
}

test('rule 6 — a plain click on the day number opens the day, keeping the address as a real link', () => {
  const onOpenDay = vi.fn();
  const { container } = cell({ dayHref: (d) => `/planning?date=${d}`, onOpenDay });
  const link = container.querySelector('a[data-day-link]');
  expect(link).toHaveAttribute('href', '/planning?date=2026-11-07'); // date-literal-ok: the cell's own day
  fireEvent.click(link);
  expect(onOpenDay).toHaveBeenCalledWith('2026-11-07'); // date-literal-ok: the cell's own day
});

test('rule 7 — the note button is labelled and opens the day note', () => {
  cell({ dayHref: () => '/x', onOpenDay: vi.fn() });
  fireEvent.click(screen.getByRole('button', { name: /Note du jour : 2026-11-07/ })); // date-literal-ok: the cell's own day
  expect(handlers.onOpenNote).toHaveBeenCalledWith('2026-11-07'); // date-literal-ok: the cell's own day
});
