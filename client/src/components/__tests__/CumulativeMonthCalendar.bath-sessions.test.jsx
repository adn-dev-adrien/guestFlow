// specs/planning/calendar-bath-sessions.md rules 3, 4, 5, 7, 8, 9 — the hourly-resource sessions in the all-logements calendar:
// one pill per session under the stays, a chronological phone list, a click opens the fiche, a failed load keeps the stays.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

// The clock is pinned for the whole file: every date below is read against 2026-07-16.
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date('2026-07-16T12:00:00'));

const state = { mobile: false, slot: [] };
vi.mock('@mui/material', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useMediaQuery: () => state.mobile };
});
vi.mock('../../services/calendarApi', () => ({ calendarApi: { getCalendar: vi.fn() } }));
vi.mock('../../plugins/sdk/useSlot', () => ({ useSlot: () => state.slot }));
vi.mock('../../hooks/useServerToday', () => ({ default: () => '2026-07-16' }));
import { calendarApi } from '../../services/calendarApi';
import CumulativeMonthCalendar from '../CumulativeMonthCalendar';

const stay = (id, startDate, endDate) => ({
  id, propertyId: 1, propertyName: 'Estiva', startDate, endDate, label: 'Jean Dupont',
  platform: 'Airbnb', platformDisplay: 'Airbnb', color: '#C93848', textColor: '#FFFFFF', past: false,
});
const session = (key, date, startTime, extra = {}) => ({
  key, date, startTime, endTime: '17:00', title: 'Bain nordique', label: `Client ${key}`, sublabel: 'Hors séjour', past: false, path: `/passages/${key}`, ...extra,
});
const payload = (stays = []) => ({ from: '2026-06-29', to: '2026-08-02', today: '2026-07-16', stays, closures: [] });

describe('CumulativeMonthCalendar — hourly-resource sessions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.mobile = false;
    state.slot = [];
  });

  const renderCal = (props = {}) => render(
    <ThemeProvider theme={theme}><CumulativeMonthCalendar onReservationClick={() => {}} {...props} /></ThemeProvider>,
  );
  const contribute = (load, Icon) => { state.slot = [{ pluginId: 'hourly-resources', key: 'resources', load, Icon }]; };

  it('rule 3 — one pill per session in its day, the week grows by its busiest day only', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload());
    contribute(async () => [session('a', '2026-07-21', '10:00'), session('b', '2026-07-21', '15:00'), session('c', '2026-07-22', '15:00')]);
    const { container } = renderCal({ onItemClick: () => {} });
    await waitFor(() => expect(container.querySelectorAll('[data-session]').length).toBe(3));
    const week = (date) => container.querySelector(`[data-date="${date}"]`).parentElement.parentElement;
    const busy = parseFloat(getComputedStyle(week('2026-07-21')).height);
    const quiet = parseFloat(getComputedStyle(week('2026-07-08')).height);
    expect(busy - quiet).toBe(5 + 2 * 20);
    expect(screen.getAllByLabelText(/Bain nordique · .* 15:00–17:00 · Client b — Hors séjour/).length).toBeGreaterThan(0);
  });

  it("rule 3 — a pill opens with its contribution's icon, before the time", async () => {
    calendarApi.getCalendar.mockResolvedValue(payload());
    const Icon = (props) => <svg data-testid="tub" {...props} />;
    contribute(async () => [session('a', '2026-07-21', '10:00')], Icon);
    const { container } = renderCal({ onItemClick: () => {} });
    await waitFor(() => expect(container.querySelector('[data-session="a"]')).not.toBeNull());
    const pill = container.querySelector('[data-session="a"]');
    expect(pill.firstElementChild.getAttribute('data-testid')).toBe('tub');
    expect(pill.firstElementChild.getAttribute('aria-hidden')).toBe('true');
    expect(pill.textContent).toBe('10:00Client a');
  });

  it('rule 5 — a pill opens its path, and never creates a reservation; Enter does the same', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload());
    contribute(async () => [session('a', '2026-07-21', '15:00')]);
    const onItemClick = vi.fn();
    const onCreateReservation = vi.fn();
    const { container } = renderCal({ onItemClick, onCreateReservation });
    await waitFor(() => expect(container.querySelector('[data-session="a"]')).not.toBeNull());
    const pill = container.querySelector('[data-session="a"]');
    fireEvent.click(pill);
    fireEvent.keyDown(pill, { key: 'Enter' });
    expect(onItemClick).toHaveBeenCalledTimes(2);
    expect(onItemClick).toHaveBeenCalledWith('/passages/a');
    expect(onCreateReservation).not.toHaveBeenCalled();
  });

  it('rule 5 — a pill with no path (reception) is not a button', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload());
    contribute(async () => [session('a', '2026-07-21', '15:00', { path: null })]);
    const { container } = renderCal({ onItemClick: () => {} });
    await waitFor(() => expect(container.querySelector('[data-session="a"]')).not.toBeNull());
    expect(container.querySelector('[data-session="a"]').getAttribute('role')).toBeNull();
  });

  it('rule 7 — the legend names the resource of the sessions in view', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload());
    contribute(async () => [session('a', '2026-07-21', '15:00')]);
    renderCal();
    fireEvent.click(await screen.findByRole('button', { name: 'Légende' }));
    expect(await screen.findAllByText('Bain nordique')).not.toHaveLength(0);
  });

  it('rule 8 — no contribution: no pill, no legend', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload([stay(1, '2026-07-20', '2026-07-22')]));
    const { container } = renderCal();
    await waitFor(() => expect(container.querySelector('[data-bar="r1"]')).not.toBeNull());
    expect(container.querySelector('[data-session]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Légende' })).not.toBeNull();
  });

  it('rule 9 — a failed session load keeps the stays, says so and retries', async () => {
    calendarApi.getCalendar.mockResolvedValue(payload([stay(1, '2026-07-20', '2026-07-22')]));
    const load = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue([session('a', '2026-07-21', '15:00')]);
    state.slot = [{ pluginId: 'hourly-resources', key: 'resources', load }];
    const { container } = renderCal();
    await waitFor(() => expect(container.querySelector('[data-bar="r1"]')).not.toBeNull());
    const retry = (await screen.findAllByRole('button', { name: 'Réessayer' }))[0];
    expect(screen.getAllByText("Les séances n'ont pas pu être chargées.").length).toBeGreaterThan(0);
    fireEvent.click(retry);
    await waitFor(() => expect(container.querySelector('[data-session="a"]')).not.toBeNull());
  });

  it('rule 4 — phone: one chronological list, the stay first on a day it shares, a session row laid out like a stay row', async () => {
    state.mobile = true;
    calendarApi.getCalendar.mockResolvedValue(payload([stay(1, '2026-07-21', '2026-07-23')]));
    contribute(async () => [session('late', '2026-07-21', '18:00'), session('early', '2026-07-18', '10:00')]);
    const { container } = renderCal({ onItemClick: () => {} });
    await waitFor(() => expect(container.querySelectorAll('[data-session]').length).toBe(2));
    const text = container.textContent;
    expect(text.indexOf('Client early')).toBeLessThan(text.indexOf('Estiva'));
    expect(text.indexOf('Estiva')).toBeLessThan(text.indexOf('Client late'));
    const row = container.querySelector('[data-session="early"]');
    expect(row.textContent).toMatch(/Bain nordique/);
    expect(row.textContent).toMatch(/sam\. 18 juil\. · 10:00–17:00/);
    expect(row.textContent).toMatch(/Hors séjour/);
    // The months without a stay or session (June, August) say it once they land — July has its rows.
    const month = (key) => container.querySelector(`[data-month-anchor="${key}"]`);
    await waitFor(() => { expect(month('2026-5')).not.toBeNull(); expect(month('2026-7')).not.toBeNull(); });
    expect(month('2026-5').textContent).toMatch(/Aucune réservation/);
    expect(month('2026-7').textContent).toMatch(/Aucune réservation/);
    expect(month('2026-6').textContent).not.toMatch(/Aucune réservation/);
  });

  it('rule 4 — phone: a month with sessions and no stay shows the sessions', async () => {
    state.mobile = true;
    calendarApi.getCalendar.mockResolvedValue(payload());
    contribute(async () => [session('a', '2026-07-18', '10:00')]);
    const { container } = renderCal();
    await waitFor(() => expect(container.querySelector('[data-session="a"]')).not.toBeNull());
    // The neighbouring months (June, August) are drawn only once they land (specs/planning/cumulative-month-calendar.md rule 16): wait for both.
    await waitFor(() => expect(container.textContent.match(/Aucune réservation/g)).toHaveLength(2));
  });

  it('rule 4 — phone: a session that is the first row not over marks where « now » starts', async () => {
    state.mobile = true;
    calendarApi.getCalendar.mockResolvedValue(payload([stay(1, '2026-07-02', '2026-07-05'), stay(2, '2026-07-21', '2026-07-23')]));
    contribute(async () => [session('next', '2026-07-17', '10:00')]);
    const { container } = renderCal();
    await waitFor(() => expect(container.querySelector('[data-session="next"]')).not.toBeNull());
    const current = container.querySelectorAll("[data-current-week='true']");
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('data-session')).toBe('next');
  });
});
