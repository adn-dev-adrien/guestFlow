// specs/planning/dashboard-events-fiche-and-sas.md rules 2-4, 7-9 — the bath's tile: a compact body (no « Arrivé / Parti / Fait » badge, no « Hors séjour »),
// the administrator's tap goes to `/passages/:id`, the SAS button opens the arrival / departure dialog, the reception's tile is inert.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import DashboardBookingTile from '../DashboardBookingTile';

const navigateSpy = vi.hoisted(() => vi.fn());
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigateSpy }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: ({ bookingId, onDone }) => <div data-testid="arrival-dialog">{bookingId}<button type="button" onClick={onDone}>finish</button></div> }));
vi.mock('../ResourceDepartureDialog', () => ({ default: ({ bookingId }) => <div data-testid="departure-dialog">{bookingId}</div> }));

const ITEM = {
  id: 9, resourceName: 'Bain nordique', displayName: 'Dupont', startTime: '17:00', endTime: '19:00', party: '2 pers.', cardState: { state: 'paid', label: 'Payé' },
};
const event = (kind, extra = {}) => ({
  key: `booking-9-${kind}`, kind, date: 'x', time: '17:00', done: false, place: 'Bain nordique', item: ITEM, sas: { side: kind, done: false, lock: null }, ...extra,
});
const renderTile = (props) => render(<MemoryRouter><DashboardBookingTile receptionMode={false} onChanged={vi.fn()} {...props} /></MemoryRouter>);

beforeEach(() => navigateSpy.mockClear());

test('rule 9 — the body is client, hours and party, payment: no done badge, no « Hors séjour »', () => {
  renderTile({ event: event('arrival', { done: true, sas: { side: 'arrival', done: true, lock: null } }) });
  const tile = screen.getByTestId('day-event-tile');
  expect(tile).toHaveTextContent('Dupont');
  expect(tile).toHaveTextContent('17:00–19:00 · 2 pers.');
  expect(tile).toHaveTextContent('Payé');
  expect(tile).not.toHaveTextContent('Hors séjour');
  expect(within(tile).queryByText('Arrivé')).toBeNull();
  expect(within(tile).queryByText('Parti')).toBeNull();
});

test('a booking paid with a gift voucher says so on its tile', () => {
  const paid = event('arrival');
  renderTile({ event: { ...paid, item: { ...ITEM, badges: [{ label: 'Bon cadeau' }] } } });
  expect(screen.getByTestId('day-event-tile')).toHaveTextContent('Bon cadeau');
});

test('rule 9 — a session tile carries no « Fait » badge', () => {
  renderTile({
    event: {
      key: 's', kind: 'session', date: 'x', time: '17:00', done: true, place: 'La Granja', item: { reservationId: 5, resourceName: 'Bain nordique', displayName: 'Camille', start: '17:00', end: '18:30' },
    },
  });
  expect(screen.queryByText('Fait')).toBeNull();
  expect(screen.queryByRole('button', { name: /Accueil|Départ/ })).toBeNull();
});

test('rule 3 — the administrator\'s tap opens the booking\'s fiche', () => {
  renderTile({ event: event('arrival') });
  fireEvent.click(screen.getByText('Dupont'));
  expect(navigateSpy).toHaveBeenCalledWith('/passages/9?from=%2F');
});

test('rule 4 — the button opens the arrival dialog, and the departure one on a departure tile, without opening the fiche', () => {
  const { unmount } = renderTile({ event: event('arrival') });
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  expect(screen.getByTestId('arrival-dialog')).toHaveTextContent('9');
  expect(navigateSpy).not.toHaveBeenCalled();
  unmount();
  renderTile({ event: event('departure') });
  fireEvent.click(screen.getByRole('button', { name: 'Départ' }));
  expect(screen.getByTestId('departure-dialog')).toHaveTextContent('9');
});

test('rule 7 — reception: the tile is inert, the finance-free body keeps its button, a lock disables it', () => {
  renderTile({ receptionMode: true, event: event('arrival', { sas: { side: 'arrival', done: false, lock: 'past' } }) });
  const tile = screen.getByTestId('day-event-tile');
  expect(tile).not.toHaveAttribute('role', 'button');
  fireEvent.click(screen.getByText('Dupont'));
  expect(navigateSpy).not.toHaveBeenCalled();
  expect(screen.queryByText('Payé')).toBeNull();
  expect(screen.getByRole('button', { name: /Séance passée/ })).toBeDisabled();
});

test('rule 5 — no `sas` on the event, no button', () => {
  renderTile({ event: { ...event('arrival'), sas: undefined } });
  expect(screen.queryByRole('button', { name: /Accueil/ })).toBeNull();
});

test('specs/planning/dashboard-events-fiche-and-sas.md rule 2 — finishing the arrival SAS from the home reads the day again, so the departure tile appears', () => {
  const onChanged = vi.fn();
  renderTile({ event: event('arrival'), onChanged });
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  fireEvent.click(screen.getByRole('button', { name: 'finish' }));
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('arrival-dialog')).not.toBeInTheDocument();
});
