// specs/reservations/reservation-fiche-declutter.md rules 19, 24 — « Séjour » of a stored reservation opens in reading mode.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ReservationFormProvider } from '../ReservationFormContext';
import StaySection from '../StaySection';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../MiniPlanningStrip', () => ({ default: () => <div data-testid="mini-planning-strip" /> }));

const stored = (overrides = {}) => {
  const ctx = makeMockContext({
    reservationId: 7, platformOptions: ['direct', 'Booking'], form: { reservationNumber: '6600000002' }, ...overrides,
  });
  render(<ReservationFormProvider value={ctx}><StaySection /></ReservationFormProvider>);
  return ctx;
};

test('a stored reservation shows the facts, the number and the platform, no field', () => {
  stored();
  expect(screen.queryByLabelText("Date d'arrivée")).not.toBeInTheDocument();
  expect(screen.getByText('6600000002')).toBeInTheDocument();
  expect(screen.getByText('Villa Test')).toBeInTheDocument();
  expect(screen.getByText(/01\/06\/2026 → 05\/06\/2026 · 4 nuits/)).toBeInTheDocument();
  expect(screen.getByText('Arrivée 15:00 · Départ 10:00')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Modifier' })).toHaveAttribute('aria-expanded', 'false');
});

test('« Modifier » opens the fields, « Replier » closes them; the number and the platform are reachable', async () => {
  const user = userEvent.setup();
  stored();
  await user.click(screen.getByRole('button', { name: 'Modifier' }));
  expect(screen.getByLabelText("Date d'arrivée")).toBeInTheDocument();
  expect(screen.getByLabelText('Numéro de réservation')).toHaveValue('6600000002');
  expect(screen.getByRole('combobox', { name: 'Plateforme' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Replier' }));
  expect(screen.queryByLabelText("Date d'arrivée")).not.toBeInTheDocument();
});

test.each([
  ['dates taken', { datesUnavailableForProperty: true, datesUnavailableMessage: 'Dates prises.' }, 'Dates prises.'],
  ['a time conflict', { liveTimeConflictMessage: 'Conflit horaire.' }, 'Conflit horaire.'],
  ['minimum nights', { minNightsState: { breached: true }, minNightsWarning: 'Minimum 3 nuits.' }, 'Minimum 3 nuits.'],
  ['a platform note', { stayRuleNotes: ['Booking a vendu 1 nuit.'] }, 'Booking a vendu 1 nuit.'],
])('%s opens the card and no « Modifier » is offered while it stands', (_label, overrides, message) => {
  stored(overrides);
  expect(screen.getByLabelText("Date d'arrivée")).toBeInTheDocument();
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
});

test.each([
  ['locked', { isReservationLocked: true }],
  ['read only', { formReadOnly: true }],
])('a %s fiche has the facts and no « Modifier »', (_label, overrides) => {
  stored(overrides);
  expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
  expect(screen.getByText('6600000002')).toBeInTheDocument();
});

test('a reservation being created and a quote open their fields as today', () => {
  for (const overrides of [{ reservationId: null }, { isDevisMode: true }]) {
    const { unmount } = render((() => {
      const ctx = makeMockContext({ platformOptions: ['direct'], ...overrides });
      return <ReservationFormProvider value={ctx}><StaySection /></ReservationFormProvider>;
    })());
    expect(screen.getByLabelText("Date d'arrivée")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
    unmount();
  }
});

test('a composed reservation carries « Plateforme » like any other stay, a quote carries none', async () => {
  const user = userEvent.setup();
  stored({ stayComposed: true, platformOptions: ['direct', 'Booking'] });
  await user.click(screen.getByRole('button', { name: 'Modifier' }));
  expect(screen.getByRole('combobox', { name: 'Plateforme' })).toBeInTheDocument();
});

test('a quote carries no « Plateforme »', () => {
  render(<ReservationFormProvider value={makeMockContext({ isDevisMode: true, reservationId: null, platformOptions: ['direct', 'Booking'] })}><StaySection /></ReservationFormProvider>);
  expect(screen.queryByRole('combobox', { name: 'Plateforme' })).not.toBeInTheDocument();
});

test('a message answered while typing leaves the fields open, « Replier » offered', () => {
  const tree = (overrides) => <ReservationFormProvider value={makeMockContext({ reservationId: 7, platformOptions: ['direct'], ...overrides })}><StaySection /></ReservationFormProvider>;
  const { rerender } = render(tree({ datesUnavailableForProperty: true, datesUnavailableMessage: 'Dates prises.' }));
  rerender(tree({}));
  expect(screen.getByLabelText("Date d'arrivée")).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Replier' })).toBeInTheDocument();
});

test('a locked stay keeps its platform editable, apart from the locked facts', async () => {
  const user = userEvent.setup();
  const ctx = stored({ isReservationLocked: true, lockedSectionSx: { opacity: 0.55, pointerEvents: 'none' }, form: { platform: 'direct' } });
  await user.click(screen.getByRole('combobox', { name: 'Plateforme' }));
  await user.click(screen.getByRole('option', { name: 'Booking' }));
  expect(ctx.updateForm).toHaveBeenCalledWith({ platform: 'Booking' });
});

test('a locked fiche that is read only shows the platform as a fact', () => {
  stored({ isReservationLocked: true, formReadOnly: true });
  expect(screen.queryByRole('combobox', { name: 'Plateforme' })).not.toBeInTheDocument();
});
