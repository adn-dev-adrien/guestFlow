// specs/planning/datepicker-close-on-select.md — reading of 2026-11-29: Safari on macOS applies a calendar pick one
// segment at a time, the focused one first. The blur that closes the calendar used to run inside the first change,
// so only the focused segment (the month) was kept. The blur now waits until the pick has settled.
import { vi } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import dayjs from 'dayjs';
import DateField, { PICK_SETTLE_MS } from '../DateField';

const inDays = (n) => dayjs().add(n, 'day').format('YYYY-MM-DD');

function Controlled({ initial, onValue }) {
  const [value, setValue] = useState(initial);
  return <DateField label="Date de départ" value={value} onChange={(e) => { setValue(e.target.value); onValue(e.target.value); }} />;
}

describe('DateField — a calendar pick applied segment by segment (Safari)', () => {
  afterEach(() => { vi.useRealTimers(); });

  test('the focus stays while the pick is applied, so every segment lands; the calendar closes afterwards', () => {
    vi.useFakeTimers();
    const start = dayjs().add(30, 'day');
    const picked = start.add(40, 'day');
    const onValue = vi.fn();
    render(<Controlled initial={start.format('YYYY-MM-DD')} onValue={onValue} />);
    const input = screen.getByLabelText('Date de départ');
    const blur = vi.spyOn(input, 'blur');

    fireEvent.pointerDown(input);
    fireEvent.change(input, { target: { value: `${start.format('YYYY')}-${picked.format('MM')}-${start.format('DD')}` } });
    expect(blur).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: `${start.format('YYYY')}-${picked.format('MM')}-${picked.format('DD')}` } });
    fireEvent.change(input, { target: { value: picked.format('YYYY-MM-DD') } });
    expect(blur).not.toHaveBeenCalled();

    vi.advanceTimersByTime(PICK_SETTLE_MS);
    expect(blur).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenLastCalledWith(picked.format('YYYY-MM-DD'));
    expect(input).toHaveValue(picked.format('YYYY-MM-DD'));
  });

  test('a key pressed before the delay ends cancels the pending blur: typing keeps the focus', () => {
    vi.useFakeTimers();
    render(<Controlled initial="" onValue={() => {}} />);
    const input = screen.getByLabelText('Date de départ');
    const blur = vi.spyOn(input, 'blur');
    fireEvent.change(input, { target: { value: inDays(35) } });
    fireEvent.keyDown(input, { key: '1' });
    vi.advanceTimersByTime(PICK_SETTLE_MS * 5);
    expect(blur).not.toHaveBeenCalled();
  });

  test('leaving the field before the delay ends cancels the pending blur', () => {
    vi.useFakeTimers();
    render(<Controlled initial="" onValue={() => {}} />);
    const input = screen.getByLabelText('Date de départ');
    const blur = vi.spyOn(input, 'blur');
    fireEvent.change(input, { target: { value: inDays(35) } });
    fireEvent.blur(input);
    vi.advanceTimersByTime(PICK_SETTLE_MS * 5);
    expect(blur).not.toHaveBeenCalled();
  });
});
