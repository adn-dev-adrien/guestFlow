// specs/planning/planning-two-views.md rule 18 (2026-12-26, planning-8) — with `onClosureClick` a closure bar, the « Tout fermé » label and
// the property grid's closure ribbon open the closure; without it (the dashboard) they stay inert.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.mock('../../services/calendarApi', () => ({ calendarApi: { getCalendar: vi.fn() } }));
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => [] }));
vi.mock('../../hooks/useServerToday', () => ({ default: () => '2026-07-16' }));
import { calendarApi } from '../../services/calendarApi';
import CumulativeMonthCalendar from '../CumulativeMonthCalendar';
import CalendarMonthGrid from '../CalendarMonthGrid';

const closure = { id: 4, propertyId: 1, propertyName: 'Gite', global: false, label: 'Travaux', startDate: '2026-07-20', endDate: '2026-07-22' };
const global = { id: 9, propertyId: null, propertyName: '', global: true, label: 'Hiver', startDate: '2026-07-25', endDate: '2026-07-28' };
const payload = (closures) => ({ from: '2026-06-01', to: '2026-08-31', today: '2026-07-16', stays: [], closures });

describe('closures open from the planning', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-16T12:00:00'));
  });
  afterEach(() => { vi.useRealTimers(); });
  const renderCal = (props = {}) => render(
    <ThemeProvider theme={theme}><CumulativeMonthCalendar onReservationClick={() => {}} {...props} /></ThemeProvider>,
  );

  it('a closure bar is a button that reports its closure id, by click and by keyboard', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload([closure]));
    const onClosureClick = vi.fn();
    const { container } = renderCal({ onClosureClick });
    await waitFor(() => expect(container.querySelector('[data-closure-bar="c4"]')).not.toBeNull());
    const bar = container.querySelector('[data-closure-bar="c4"]');
    expect(bar).toHaveAttribute('role', 'button');
    fireEvent.click(bar);
    fireEvent.keyDown(bar, { key: 'Enter' });
    expect(onClosureClick.mock.calls).toEqual([[4], [4]]);
  });

  it('the label of a closure of every logement opens it too', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload([global]));
    const onClosureClick = vi.fn();
    renderCal({ onClosureClick });
    const buttons = await screen.findAllByRole('button', { name: /Hiver/ });
    expect(buttons.length).toBeGreaterThan(0);
    buttons.forEach((b) => fireEvent.click(b));
    expect(onClosureClick).toHaveBeenCalledWith(9);
  });

  it('without the handler the bar stays inert', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload([closure]));
    const { container } = renderCal();
    await waitFor(() => expect(container.querySelector('[data-closure-bar="c4"]')).not.toBeNull());
    expect(container.querySelector('[data-closure-bar="c4"]')).toHaveAttribute('role', 'img');
  });

  it('the property grid ribbon of a closure that meets a stay opens the closure', () => {
    const onClosureClick = vi.fn();
    const stays = [{ id: 1, propertyId: 1, propertyName: 'Gite', startDate: '2026-07-19', endDate: '2026-07-21', label: 'Jean', guestLabel: 'Jean', platform: 'Airbnb', platformDisplay: 'Airbnb', color: '#C93848', textColor: '#fff', past: false }];
    const { container } = render(
      <ThemeProvider theme={theme}>
        <CalendarMonthGrid year={2026} month={6} stays={stays} closures={[closure]} renderCell={(d) => <div key={d} />} onReservationClick={() => {}} onClosureClick={onClosureClick} />
      </ThemeProvider>,
    );
    const ribbon = container.querySelector('[data-closure-ribbon="c4"]');
    expect(ribbon).not.toBeNull();
    fireEvent.click(ribbon);
    expect(onClosureClick).toHaveBeenCalledWith(4);
  });
});
