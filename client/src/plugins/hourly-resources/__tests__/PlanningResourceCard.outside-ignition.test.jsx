// specs/resources/resource-ignition-task.md rule 8, §4.2 — an outside booking's « Démarrer » card: its toggle payload, its click, and the
// lineId a stay session's tick now forwards.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';

import PlanningResourceCard from '../PlanningResourceCard';
import { calendarApi } from '../../../services/calendarApi';

vi.mock('../../../services/calendarApi', () => ({ calendarApi: { setPlanningResourceCardDone: vi.fn().mockResolvedValue({ ok: true }) } }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn() }) }));

const IGNITION = {
  // date-literal-ok: an address to follow, never compared with today
  bookingId: 12, reservationId: null, lineId: null, resourceId: 3, name: 'Bain nordique', kind: 'ignition',
  sessionDate: '2026-11-20', sessionStart: '13:00', dayOffset: 1, time: null, done: false, // date-literal-ok: an address to follow
};
const STAY = {
  // date-literal-ok: pure payload shape
  reservationId: 7, resourceId: 2, lineId: 41, name: 'Bain nordique', date: '2026-10-10', start: '15:00', end: '16:00', kind: 'session', done: false,
};

function Where() {
  const location = useLocation();
  return <div data-testid="where">{`${location.pathname}${location.search}`}</div>;
}
const renderCard = (kind, item, onOpenReservation) => render(
  <MemoryRouter initialEntries={['/planning']}>
    <Routes>
      <Route path="/planning" element={<PlanningResourceCard entry={{ key: 'k', time: null, kind, item }} reload={vi.fn()} onOpenReservation={onOpenReservation} />} />
      <Route path="/passages/:id" element={<Where />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => calendarApi.setPlanningResourceCardDone.mockClear());

test('ticking an outside ignition sends { bookingId, done, kind } only', async () => {
  renderCard('ignition', IGNITION, vi.fn());
  fireEvent.click(screen.getByRole('checkbox'));
  await waitFor(() => expect(calendarApi.setPlanningResourceCardDone).toHaveBeenCalledWith({ bookingId: 12, done: true, kind: 'ignition' }));
});

test('clicking an outside ignition card opens the fiche of the booking (rule 4), not a null reservation', () => {
  const open = vi.fn();
  renderCard('ignition', IGNITION, open);
  fireEvent.click(screen.getByRole('button'));
  expect(open).not.toHaveBeenCalled();
  expect(screen.getByTestId('where').textContent).toBe('/passages/12?from=%2Fplanning');
});

test('with no way to open a booking (reception) the card is not presented as clickable', () => {
  renderCard('ignition', IGNITION, undefined);
  expect(screen.queryByRole('button')).toBeNull();
});

test('a stay session tick forwards its lineId', async () => {
  renderCard('session', STAY, vi.fn());
  fireEvent.click(screen.getByRole('checkbox'));
  await waitFor(() => expect(calendarApi.setPlanningResourceCardDone).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 7, lineId: 41, done: true })));
});
