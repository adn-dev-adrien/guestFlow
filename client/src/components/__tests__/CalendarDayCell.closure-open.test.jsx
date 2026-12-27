// specs/planning/planning-two-views.md rule 18 — on a logement grid a closed day opens its closure (a full day, the closed half of a
// start or reopening day, the phone agenda row); the free half still creates; today keeps its ring on a closed day.
import React from 'react';
import { vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import CalendarDayCell from '../CalendarDayCell';
import CalendarDayAgenda from '../CalendarDayAgenda';

// date-literal-ok: closure days are matched against these literals only, today is passed in
const closures = [{ id: 7, propertyId: 1, label: 'Travaux', startDate: '2026-11-10', endDate: '2026-11-13' }];
const rect = { left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 };

function cell(day, props = {}) {
  const onClosureClick = vi.fn();
  const onMouseDown = vi.fn();
  const el = render(
    <ThemeProvider theme={theme}>
      <CalendarDayCell
        day={day} y={2026} m={10} reservations={[]} devisList={[]} closures={closures} selectedProp={1}
// date-literal-ok: pinned fixture day, nothing reads the real clock
        publicHolidays={new Set()} today="2026-10-28" cleaningHours={3} inDrag={false} isDragging={false}
        onReservationClick={vi.fn()} onMouseDown={onMouseDown} onMouseEnter={vi.fn()} onOpenNote={vi.fn()}
        onOpenNewReservation={vi.fn()} onDevisClick={vi.fn()} onClosureClick={onClosureClick} {...props}
      />
    </ThemeProvider>,
  ).container.querySelector('[data-date]');
  return { el, onClosureClick, onMouseDown };
}

test('a full closed day opens its closure and starts no selection', () => {
  const { el, onClosureClick, onMouseDown } = cell(11);
  fireEvent.mouseDown(el);
  fireEvent.click(el);
  expect(onClosureClick).toHaveBeenCalledWith(7);
  expect(onMouseDown).not.toHaveBeenCalled();
});

test('the closed half of the start day opens the closure, the free half does not', () => {
  const { el, onClosureClick } = cell(10);
  el.getBoundingClientRect = () => rect;
  fireEvent.click(el, { clientX: 90, clientY: 90 });
  expect(onClosureClick).toHaveBeenCalledWith(7);
  onClosureClick.mockClear();
  fireEvent.click(el, { clientX: 5, clientY: 5 });
  expect(onClosureClick).not.toHaveBeenCalled();
});

test('a closed day with no handler stays inert', () => {
  const { el } = cell(11, { onClosureClick: undefined });
  fireEvent.click(el);
  expect(getComputedStyle(el).cursor).toBe('default');
});

test('today keeps its 2 px ring on a closed day', () => {
// date-literal-ok: pinned fixture day, nothing reads the real clock
  const { el } = cell(11, { today: '2026-11-11' });
  expect(getComputedStyle(el).borderTopWidth).toBe('2px');
  expect(getComputedStyle(el).borderTopStyle).toBe('solid');
});

test('the phone agenda row of a closure opens it', () => {
  const onClosureClick = vi.fn();
  const { container } = render(
    <ThemeProvider theme={theme}>
      <CalendarDayAgenda
// date-literal-ok: pinned fixture day, nothing reads the real clock
        year={2026} month={10} today="2026-10-28" selectedProp={1} stays={[]} closures={closures} devisList={[]}
        calendarNotes={{}} publicHolidays={new Set()} onReservationClick={vi.fn()} onClosureClick={onClosureClick}
        onDevisClick={vi.fn()} onOpenNewReservation={vi.fn()} onOpenNote={vi.fn()} dayHref={(d) => `/p?date=${d}`} onOpenDay={vi.fn()}
      />
    </ThemeProvider>,
  );
  // date-literal-ok: the agenda row is looked up by its day, nothing compares it with today
  fireEvent.click(container.querySelector('[data-day="2026-11-11"] [data-ribbon]'));
  expect(onClosureClick).toHaveBeenCalledWith(7);
});
