// specs/reservations/reservation-fiche-declutter.md rules 19, 24 — « Voyageurs » of a stored reservation opens in reading mode.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReservationFormProvider } from '../ReservationFormContext';
import GuestsBedsSection from '../GuestsBedsSection';
import { makeMockContext } from './mockReservationForm';

const stored = (overrides = {}) => {
  const ctx = makeMockContext({ reservationId: 7, form: { adults: 2, children: 1, babies: 1, babyBeds: 1 }, ...overrides });
  render(<ReservationFormProvider value={ctx}><GuestsBedsSection /></ReservationFormProvider>);
  return ctx;
};

test('the party and the baby bed are plain facts, « Modifier » opens the counters', async () => {
  const user = userEvent.setup();
  stored();
  expect(screen.queryByLabelText('Adultes')).not.toBeInTheDocument();
  expect(screen.getByText('2 adultes · 1 enfant · 1 bébé')).toBeInTheDocument();
  expect(screen.getByText('Lits bébé')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Modifier' }));
  expect(screen.getByLabelText('Adultes')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Replier' }));
  expect(screen.queryByLabelText('Adultes')).not.toBeInTheDocument();
});

test('a capacity overrun opens the card and keeps it open', () => {
  stored({ exceedsGuestsCapacity: true, guestsCount: 9, maxGuestsAllowed: 6 });
  expect(screen.getByLabelText('Adultes')).toBeInTheDocument();
  expect(screen.getByText(/Capacité dépassée/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
});

test('a refused number opens the card', () => {
  stored({ form: { adults: -1, children: 0, babies: 0 } });
  expect(screen.getByLabelText('Adultes')).toBeInTheDocument();
});

test('a locked fiche has the facts and no « Modifier »', () => {
  stored({ isReservationLocked: true });
  expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
  expect(screen.getByText(/2 adultes/)).toBeInTheDocument();
});

test('a reservation being created keeps its counters', () => {
  stored({ reservationId: null });
  expect(screen.getByLabelText('Adultes')).toBeInTheDocument();
});

test('an overrun corrected while typing leaves the counters open', () => {
  const tree = (overrides) => <ReservationFormProvider value={makeMockContext({ reservationId: 7, form: { adults: 2, children: 0, babies: 0 }, ...overrides })}><GuestsBedsSection /></ReservationFormProvider>;
  const { rerender } = render(tree({ exceedsGuestsCapacity: true, guestsCount: 9, maxGuestsAllowed: 6 }));
  rerender(tree({}));
  expect(screen.getByLabelText('Adultes')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Replier' })).toBeInTheDocument();
});
