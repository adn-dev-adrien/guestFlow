// specs/resources/outside-booking-fiche-page.md rule 40 — the card of an arrived outside session carries the stay departure card's icon « Départ », which opens the departure SAS in place;
// the green « Revoir le départ » once departed; the reception's lock reasons; the warning chip « Séance terminée — départ à faire » when `departureDue`; « Parti » once departed.
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import PlanningResourceCard from '../PlanningResourceCard';

// The plugins' slots need the auth context: this card renders none of them here.
vi.mock('../../sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));
vi.mock('../../../api', () => ({ default: {} }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: () => <div data-testid="arrival-dialog" /> }));
const departure = vi.hoisted(() => ({ props: null }));
vi.mock('../ResourceDepartureDialog', () => ({
  default: (props) => { departure.props = props; return <div data-testid="departure-dialog">{props.bookingId}</div>; },
}));

const BOOKING = {
  // date-literal-ok: an address to follow, never compared with today
  id: 12, resourceId: 3, resourceName: 'Bain nordique', date: '2026-11-20', startTime: '18:00', endTime: '19:00',
  displayName: 'Dupont', paid: true, external: true, arrivalSasDone: true, departureSasDone: false, departureDue: false,
};

const renderCard = (item) => {
  const reload = vi.fn();
  render(
    <MemoryRouter initialEntries={['/planning']}>
      <PlanningResourceCard entry={{ key: `rb-${item.id}`, time: item.startTime, kind: 'booking', item }} reload={reload} onOpenReservation={vi.fn()} />
    </MemoryRouter>,
  );
  return reload;
};

test('rule 40 — before the arrival the card carries « Accueil », not « Départ »', () => {
  renderCard({ ...BOOKING, arrivalSasDone: false });
  expect(screen.getByRole('button', { name: 'Accueil' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Départ' })).toBeNull();
});

test('rule 40 — « Départ » opens the departure SAS in place; its completion reloads the day and closes it', () => {
  const reload = renderCard(BOOKING);
  fireEvent.click(screen.getByRole('button', { name: 'Départ' }));
  expect(screen.getByTestId('departure-dialog')).toHaveTextContent('12');
  act(() => departure.props.onDone());
  expect(reload).toHaveBeenCalled();
  expect(screen.queryByTestId('departure-dialog')).toBeNull();
});

test('rule 40 — once departed: the green « Revoir le départ » and the « Parti » state; it still opens the SAS', () => {
  renderCard({ ...BOOKING, departureSasDone: true });
  fireEvent.click(screen.getByRole('button', { name: 'Revoir le départ' }));
  expect(screen.getByTestId('departure-dialog')).toBeInTheDocument();
  expect(screen.getByText('Parti')).toBeInTheDocument();
});

test('rule 40 — `departureDue` shows the warning chip « Séance terminée — départ à faire »; absent otherwise', () => {
  const first = render(
    <MemoryRouter><PlanningResourceCard entry={{ key: 'a', time: '18:00', kind: 'booking', item: { ...BOOKING, departureDue: true } }} reload={vi.fn()} onOpenReservation={vi.fn()} /></MemoryRouter>,
  );
  expect(screen.getByText('Séance terminée — départ à faire')).toBeInTheDocument();
  first.unmount();
  renderCard(BOOKING);
  expect(screen.queryByText('Séance terminée — départ à faire')).toBeNull();
});

test.each([
  ['done', 'Départ déjà fait — modification réservée à l\'administrateur'],
  ['past', 'Séance passée — seules les séances du jour sont modifiables'],
  ['future', 'Séance à venir — modifiable le jour de la séance'],
])('rule 40 — locked « %s » for the reception: greyed, its reason as the name, no SAS', (reason, words) => {
  renderCard({ ...BOOKING, departureSasLock: reason });
  const icon = screen.getByRole('button', { name: words });
  expect(icon).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(icon);
  expect(screen.queryByTestId('departure-dialog')).toBeNull();
});
