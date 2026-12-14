// specs/resources/outside-booking-fiche-page.md rules 4-6 — Calendrier › Ressources keeps its resource and week in the URL (replaced, not pushed) so a fiche
// opened from here comes back to the same ones; a block, an empty slot and « Nouvelle réservation » navigate straight to the fiche with `from`.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import DialogProvider from '../../../components/DialogProvider';

const { getResources, getResourceBookings } = vi.hoisted(() => ({ getResources: vi.fn(), getResourceBookings: vi.fn() }));
vi.mock('../../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getResources } }));
vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { getResourceBookings } }));

import ResourcePlanningPage from '../ResourcePlanningPage';

const BAIN = { id: 3, name: 'Bain', isComplex: 1, openTime: '08:00', closeTime: '22:00', slotDuration: 60 };
const SAUNA = { id: 4, name: 'Sauna', isComplex: 1, openTime: '08:00', closeTime: '22:00', slotDuration: 60 };
const row = (id, kind = 'booking') => ({
  // date-literal-ok: an address to follow, never compared with today
  id, resourceId: 4, date: '2026-12-02', startTime: '10:00', endTime: '11:00', kind, reservationId: kind === 'session' ? 77 : null,
  displayName: `Client${id}`, totalPrice: 30, paid: false, turnoverMinutes: 0,
});

function Where() {
  const location = useLocation();
  return <div data-testid="where">{`${location.pathname}${location.search}`}</div>;
}

beforeEach(() => {
  window.matchMedia = (query) => ({
    matches: /min-width/.test(query), media: query, onchange: null, dispatchEvent: () => false,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  });
  getResources.mockReset().mockResolvedValue([BAIN, SAUNA]);
  getResourceBookings.mockReset().mockImplementation(({ resourceId, weekStart }) => Promise.resolve(
    // date-literal-ok: an address to follow, never compared with today
    resourceId === 4 && weekStart === '2026-11-30' ? [row(40, 'session'), row(41)] : [],
  ));
});
afterEach(() => { delete window.matchMedia; });

const renderAt = (url) => render(
  <MemoryRouter initialEntries={[url]}>
    <ThemeProvider theme={theme}><DialogProvider>
      <Routes>
        <Route path="/resource-planning" element={<><ResourcePlanningPage /><Where /></>} />
        <Route path="/passages/*" element={<Where />} />
        <Route path="/reservations/:id" element={<Where />} />
      </Routes>
    </DialogProvider></ThemeProvider>
  </MemoryRouter>,
);

test('rule 6 — the resource and the week of the URL are the ones on screen', async () => {
  // date-literal-ok: an address to follow, never compared with today
  renderAt('/resource-planning?resource=4&week=2026-11-30');
  // date-literal-ok: the week comes from the URL under test, not from today
  await waitFor(() => expect(getResourceBookings).toHaveBeenCalledWith({ resourceId: 4, weekStart: '2026-11-30' }));
  expect(await screen.findByLabelText(/Client41/, {}, { timeout: 5000 })).toBeInTheDocument();
});

test('rule 6 — a date in the middle of the week reads as its Monday', async () => {
  // date-literal-ok: an address to follow, never compared with today
  renderAt('/resource-planning?resource=4&week=2026-12-02');
  // date-literal-ok: the week comes from the URL under test, not from today
  await waitFor(() => expect(getResourceBookings).toHaveBeenCalledWith({ resourceId: 4, weekStart: '2026-11-30' }));
});

test('rule 6 — changing the week writes it to the URL, replacing the entry', async () => {
  // date-literal-ok: an address to follow, never compared with today
  renderAt('/resource-planning?resource=4&week=2026-11-30');
  await screen.findByLabelText(/Client41/, {}, { timeout: 5000 });
  fireEvent.click(screen.getAllByRole('button', { name: 'Semaine suivante' })[0]);
  // date-literal-ok: an address to follow, never compared with today
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/resource-planning?resource=4&week=2026-12-07'));
});

test('rule 6 — a resource unknown to the list falls back to the first one', async () => {
  renderAt('/resource-planning?resource=99');
  await waitFor(() => expect(getResourceBookings).toHaveBeenCalledWith(expect.objectContaining({ resourceId: 3 })));
});

test('rules 4, 5 — a click on an outside booking opens its fiche, back to this resource and week', async () => {
  // date-literal-ok: an address to follow, never compared with today
  renderAt('/resource-planning?resource=4&week=2026-11-30');
  fireEvent.click((await screen.findByLabelText(/Client41/, {}, { timeout: 5000 })).firstChild);
  // date-literal-ok: an address to follow, never compared with today
  expect(screen.getByTestId('where').textContent).toBe(`/passages/41?from=${encodeURIComponent('/resource-planning?resource=4&week=2026-11-30')}`);
});

test('rule 13 — a session of a stay opens its reservation fiche with the same origin', async () => {
  // date-literal-ok: an address to follow, never compared with today
  renderAt('/resource-planning?resource=4&week=2026-11-30');
  fireEvent.click((await screen.findByLabelText(/Client40/, {}, { timeout: 5000 })).firstChild);
  // date-literal-ok: an address to follow, never compared with today
  expect(screen.getByTestId('where').textContent).toBe(`/reservations/77?from=${encodeURIComponent('/resource-planning?resource=4&week=2026-11-30')}`);
});

test('rule 4 — « Nouvelle réservation » opens a new session on this resource, back to this week', async () => {
  // date-literal-ok: an address to follow, never compared with today
  renderAt('/resource-planning?resource=4&week=2026-11-30');
  await screen.findByLabelText(/Client41/, {}, { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: 'Nouvelle réservation' }));
  const where = screen.getByTestId('where').textContent;
  expect(where).toMatch(/^\/passages\/nouveau\?resource=4&date=\d{4}-\d{2}-\d{2}&time=08%3A00&from=/);
  expect(decodeURIComponent(where.split('from=')[1])).toBe('/resource-planning?resource=4&week=2026-11-30');
});
