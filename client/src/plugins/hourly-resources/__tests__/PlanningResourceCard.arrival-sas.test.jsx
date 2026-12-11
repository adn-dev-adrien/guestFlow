// specs/resources/outside-booking-fiche-page.md rules 11, 15-18 — the outside-booking card carries the stay card's SAS launcher: « Accueil »,
// « Revoir l'accueil » once arrived, greyed with the session's words when the server locks it for the reception; it opens the mini SAS in place.
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import PlanningResourceCard from '../PlanningResourceCard';

// The plugins' slots need the auth context: this card renders none of them here.
vi.mock('../../sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));
vi.mock('../../../api', () => ({ default: {} }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
const arrival = vi.hoisted(() => ({ props: null }));
vi.mock('../ResourceArrivalDialog', () => ({
  default: (props) => { arrival.props = props; return <div data-testid="arrival-dialog">{props.bookingId}</div>; },
}));

const BOOKING = {
  // date-literal-ok: an address to follow, never compared with today
  id: 12, resourceId: 3, resourceName: 'Bain nordique', date: '2026-11-20', startTime: '18:00', endTime: '19:00',
  displayName: 'Dupont', paid: false, external: true, arrivalSasDone: false,
};

const renderCard = (item, extra = {}) => {
  const reload = vi.fn();
  render(
    <MemoryRouter initialEntries={['/planning']}>
      <PlanningResourceCard entry={{ key: `rb-${item.id}`, time: item.startTime, kind: 'booking', item }} reload={reload} {...extra} />
    </MemoryRouter>,
  );
  return reload;
};

test('rule 11 — « Accueil » opens the mini SAS in place, on the planning', () => {
  renderCard(BOOKING, { onOpenReservation: vi.fn() });
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  expect(screen.getByTestId('arrival-dialog')).toHaveTextContent('12');
});

test('rule 11 — a completed arrival reloads the day and closes the SAS', () => {
  const reload = renderCard(BOOKING, { onOpenReservation: vi.fn() });
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  act(() => arrival.props.onDone());
  expect(reload).toHaveBeenCalled();
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
});

test('rule 11 — closing the SAS leaves the planning as it was', () => {
  const reload = renderCard(BOOKING, { onOpenReservation: vi.fn() });
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  act(() => arrival.props.onClose());
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
  expect(reload).not.toHaveBeenCalled();
});

test('rules 16, 40 — once arrived the card’s launcher is the departure SAS’s (« Revoir l\'accueil » stays on the fiche), not the arrival one', () => {
  renderCard({ ...BOOKING, arrivalSasDone: true }, { onOpenReservation: vi.fn() });
  expect(screen.queryByRole('button', { name: 'Revoir l’accueil' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Départ' })).toBeInTheDocument();
});

test.each([
  ['done', 'Accueil déjà fait — modification réservée à l\'administrateur'],
  ['past', 'Séance passée — seules les séances du jour sont modifiables'],
  ['future', 'Séance à venir — modifiable le jour de la séance'],
])('rule 17 — locked « %s » for the reception: greyed, focusable, its reason as the name, no SAS', (reason, words) => {
  renderCard({ ...BOOKING, arrivalSasLock: reason });
  const icon = screen.getByRole('button', { name: words });
  expect(icon).toHaveAttribute('aria-disabled', 'true');
  expect(icon).not.toBeDisabled();
  fireEvent.click(icon);
  expect(screen.queryByTestId('arrival-dialog')).toBeNull();
});

test('rule 18 — the reception card is inert but its icon is its action', () => {
  renderCard(BOOKING);
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  expect(screen.getByTestId('arrival-dialog')).toBeInTheDocument();
  expect(arrival.props.onOpenFiche).toBeUndefined();
});

test('rule 11 — a booking that is not outside a stay has no SAS icon', () => {
  renderCard({ ...BOOKING, external: false });
  expect(screen.queryByRole('button', { name: 'Accueil' })).toBeNull();
});
