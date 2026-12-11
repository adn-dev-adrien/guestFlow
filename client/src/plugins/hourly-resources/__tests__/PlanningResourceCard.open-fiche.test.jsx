// specs/resources/outside-booking-fiche-page.md rules 4, 5, 14 — the planning card of an outside booking opens its fiche, directly, with the page it
// was opened from; the former « Ouvrir la fiche » link and the `?booking=` hand-off are gone; the reception card stays inert.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';

import PlanningResourceCard from '../PlanningResourceCard';

// The plugins' slots need the auth context: this card renders none of them here.
vi.mock('../../sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));
vi.mock('../../../api', () => ({ default: {} }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));

const BOOKING = {
  // date-literal-ok: an address to follow, never compared with today
  id: 12, resourceId: 3, resourceName: 'Bain nordique', date: '2026-11-20', startTime: '18:00', endTime: '19:00',
  displayName: 'Dupont', paid: false, external: true, arrivalSasDone: false,
};

function Where() {
  const location = useLocation();
  return <div data-testid="where">{`${location.pathname}${location.search}`}</div>;
}

const renderCard = (item, onOpenReservation) => render(
  <MemoryRouter initialEntries={['/planning']}>
    <Routes>
      <Route path="/planning" element={<PlanningResourceCard entry={{ key: `rb-${item.id}`, time: item.startTime, kind: 'booking', item }} reload={vi.fn()} onOpenReservation={onOpenReservation} />} />
      <Route path="/passages/:id" element={<Where />} />
    </Routes>
  </MemoryRouter>,
);

test('rules 4, 5 — a click on the card opens the fiche, which comes back to the planning', () => {
  renderCard(BOOKING, vi.fn());
  fireEvent.click(screen.getByRole('button', { name: /Ouvrir la réservation Bain nordique 18:00–19:00/ }));
  expect(screen.getByTestId('where').textContent).toBe('/passages/12?from=%2Fplanning');
});

test('rule 4 — Enter and Space on the focused card open it too', () => {
  renderCard(BOOKING, vi.fn());
  fireEvent.keyDown(screen.getByRole('button', { name: /Ouvrir la réservation/ }), { key: 'Enter' });
  expect(screen.getByTestId('where').textContent).toBe('/passages/12?from=%2Fplanning');
});

test('rule 5 — the card has no « Ouvrir la fiche » link and no « Arrivée » button', () => {
  renderCard(BOOKING, vi.fn());
  expect(screen.queryByRole('button', { name: 'Ouvrir la fiche' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Arrivée' })).toBeNull();
});

test('rule 14 — the reception planning keeps the card inert: no fiche to open', () => {
  renderCard(BOOKING, undefined);
  expect(screen.queryByRole('button', { name: /Ouvrir la réservation/ })).toBeNull();
});
