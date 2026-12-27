import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';

import ReservationCard from '../ReservationCard';

// The plugins' slots need the auth context: this card renders none of them here.
vi.mock('../../plugins/sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));

// specs/planning/planning-two-views.md rules 9, 10 — the arrival is one line: time, guest, grey line, « Prêt » tick, SAS
// button; what needs action stays on the closed line as a badge; the rest opens with the line.

const BASE = {
  id: 100,
  clientId: 55,
  firstName: 'Famille',
  lastName: 'Dupont',
  propertyName: 'Gîte',
  platform: 'airbnb',
  checkInTime: '15:00',
  checkInReady: false,
  adults: 2, children: 1, teens: 0, babies: 0,
  doubleBeds: 1, singleBeds: 2, babyBeds: 0,
  options: [],
  resources: [],
};

function noop() {}
const unfold = () => fireEvent.click(screen.getByRole('button', { expanded: false }));

test('the line shows the time, the guest and the grey line (property · platform · party)', () => {
  render(<ReservationCard reservation={BASE} onToggleReady={noop} />);
  expect(screen.getByText('15:00')).toBeInTheDocument();
  expect(screen.getByText('Famille Dupont')).toBeInTheDocument();
  expect(screen.getByText('Gîte · Airbnb · 2 adultes, 1 enfant')).toBeInTheDocument();
});

test('the time defaults to 15:00 when checkInTime is missing', () => {
  render(<ReservationCard reservation={{ ...BASE, checkInTime: undefined }} onToggleReady={noop} />);
  expect(screen.getByText('15:00')).toBeInTheDocument();
});

test('the detail is folded, then lists the beds, options, resources and the note', () => {
  const r = { ...BASE, options: [{ title: 'Linge', billedUnits: 2 }], resources: [{ name: 'Spa', quantity: 1 }], notes: 'Allergique aux chats' };
  render(<ReservationCard reservation={r} onToggleReady={noop} />);
  expect(screen.queryByText('Allergique aux chats')).not.toBeInTheDocument();
  unfold();
  expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument();
  expect(screen.getByText('1 double, 2 simples')).toBeInTheDocument();
  expect(screen.getByText('Linge ×2')).toBeInTheDocument();
  expect(screen.getByText('Spa ×1')).toBeInTheDocument();
  expect(screen.getByText('Allergique aux chats')).toBeInTheDocument();
});

test('a stay with nothing more to say has no fold', () => {
  render(<ReservationCard reservation={{ ...BASE, doubleBeds: 0, singleBeds: 0 }} onToggleReady={noop} />);
  expect(screen.queryByRole('button', { expanded: false })).not.toBeInTheDocument();
});

test('a baby bed alone is a bed to prepare', () => {
  render(<ReservationCard reservation={{ ...BASE, doubleBeds: 0, singleBeds: 0, babyBeds: 1 }} onToggleReady={noop} />);
  unfold();
  expect(screen.getByText('1 bébé')).toBeInTheDocument();
});

test('the fiche and client links are in the detail, and only when the handlers are given', () => {
  const onOpenReservation = vi.fn();
  const onOpenClient = vi.fn();
  render(<ReservationCard reservation={BASE} onToggleReady={noop} onOpenReservation={onOpenReservation} onOpenClient={onOpenClient} />);
  unfold();
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la fiche' }));
  expect(onOpenReservation).toHaveBeenCalledWith(100);
  fireEvent.click(screen.getByRole('button', { name: 'Fiche client' }));
  expect(onOpenClient).toHaveBeenCalledWith(55);
});

test('without handlers (reception) the detail has no link', () => {
  render(<ReservationCard reservation={BASE} onToggleReady={noop} />);
  unfold();
  expect(screen.queryByRole('button', { name: 'Ouvrir la fiche' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Fiche client' })).not.toBeInTheDocument();
});

test('SAS button — opens the arrival SAS, and stays a clickable ✓ once done', () => {
  const onOpenSas = vi.fn();
  const { unmount } = render(<ReservationCard reservation={BASE} onToggleReady={noop} onOpenSas={onOpenSas} />);
  fireEvent.click(screen.getByRole('button', { name: 'Accueil' }));
  expect(onOpenSas).toHaveBeenCalledWith(100);
  unmount();
  render(<ReservationCard reservation={{ ...BASE, arrivalSasDoneAt: '2026-06-13 09:00:00' }} onToggleReady={noop} onOpenSas={onOpenSas} />);
  expect(screen.getByRole('button', { name: 'Revoir l’accueil' })).not.toBeDisabled();
});

// specs/sas/reception-sas-today-only.md §3.3 — the server resolves the lock reason; the line only disables the control.
test.each([
  ['done', "Check-in déjà effectué — modification réservée à l'administrateur"],
  ['past', 'Check-in passé — seuls les check-in du jour sont modifiables'],
  ['future', "Check-in à venir — modifiable le jour de l'arrivée"],
])('SAS button — arrivalSasLock=%s disables it with its tooltip', (reason, label) => {
  const onOpenSas = vi.fn();
  render(<ReservationCard reservation={{ ...BASE, arrivalSasLock: reason }} onToggleReady={noop} onOpenSas={onOpenSas} />);
  const sasBtn = screen.getByRole('button', { name: label });
  expect(sasBtn).toBeDisabled();
  fireEvent.click(sasBtn);
  expect(onOpenSas).not.toHaveBeenCalled();
});

test('the « Prêt » tick is labelled with the guest, toggles, and does not fold the line', () => {
  const onToggleReady = vi.fn();
  render(<ReservationCard reservation={BASE} onToggleReady={onToggleReady} />);
  const tick = screen.getByRole('checkbox', { name: 'Marquer comme prêt : Famille Dupont' });
  expect(tick).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(tick);
  expect(onToggleReady).toHaveBeenCalledWith(BASE);
  expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument();
});

test('a ready stay reads as ticked', () => {
  render(<ReservationCard reservation={{ ...BASE, checkInReady: true }} onToggleReady={noop} />);
  expect(screen.getByRole('checkbox', { name: 'Logement prêt : Famille Dupont' })).toHaveAttribute('aria-checked', 'true');
});

test('« Prêt » tick — checkInStatusEditable=false disables it with the day tooltip', () => {
  render(<ReservationCard reservation={{ ...BASE, checkInStatusEditable: false }} onToggleReady={noop} />);
  expect(screen.getByRole('checkbox', { name: /Statut modifiable uniquement le jour de l'arrivée/ })).toBeDisabled();
});

test('alertInfo — the explanation is a badge on the closed line', () => {
  render(<ReservationCard reservation={BASE} onToggleReady={noop} alertInfo={{ type: 'red', explanation: 'Ménage serré : 1 h' }} />);
  expect(screen.getByText('Ménage serré : 1 h')).toBeInTheDocument();
});

test('no alert, no badge', () => {
  const { container } = render(<ReservationCard reservation={BASE} onToggleReady={noop} />);
  expect(container.querySelector('.MuiChip-root')).toBeNull();
});

test('complement — « Complément à percevoir » with the amount, « Complément perçu » once paid, nothing at 0', () => {
  const { rerender } = render(<ReservationCard reservation={{ ...BASE, complementAmount: 42.5 }} onToggleReady={noop} />);
  expect(screen.getByText(/Complément à percevoir : 42,50/)).toBeInTheDocument();
  rerender(<ReservationCard reservation={{ ...BASE, complementAmount: 42.5, complementPaid: true }} onToggleReady={noop} />);
  expect(screen.getByText(/^Complément perçu : 42,50/)).toBeInTheDocument();
  expect(screen.queryByText(/à percevoir.*perçu|\(perçu\)/)).not.toBeInTheDocument();
  rerender(<ReservationCard reservation={{ ...BASE, complementAmount: 0 }} onToggleReady={noop} />);
  expect(screen.queryByText(/Complément/)).not.toBeInTheDocument();
});

test('a complement deferred to the check-out is not on the arrival line (arrival-sas-rework rule 46); once collected it reads as perçu', () => {
  const { rerender } = render(<ReservationCard reservation={{ ...BASE, complementAmount: 10, complementDeferredToCheckout: true }} onToggleReady={noop} />);
  expect(screen.queryByText(/Complément/)).not.toBeInTheDocument();
  rerender(<ReservationCard reservation={{ ...BASE, complementAmount: 10, complementDeferredToCheckout: true, complementPaid: true }} onToggleReady={noop} />);
  expect(screen.getByText(/Complément perçu : 10,00/)).toBeInTheDocument();
});

test('caution — « Caution à percevoir » until received, nothing without a caution', () => {
  const { rerender } = render(<ReservationCard reservation={{ ...BASE, cautionAmount: 300, cautionReceived: 0 }} onToggleReady={noop} />);
  expect(screen.getByText(/Caution à percevoir : 300,00/)).toBeInTheDocument();
  rerender(<ReservationCard reservation={{ ...BASE, cautionAmount: 300, cautionReceived: 1 }} onToggleReady={noop} />);
  expect(screen.queryByText(/Caution/)).not.toBeInTheDocument();
  rerender(<ReservationCard reservation={{ ...BASE, cautionAmount: 0 }} onToggleReady={noop} />);
  expect(screen.queryByText(/Caution/)).not.toBeInTheDocument();
});

test('bed linen alert — « non pris » and the capacity mismatch', () => {
  const { rerender } = render(<ReservationCard reservation={{ ...BASE, bedLinenAlert: { type: 'no_linen' } }} onToggleReady={noop} />);
  expect(screen.getByText('Linge de lit non pris')).toBeInTheDocument();
  rerender(<ReservationCard reservation={{ ...BASE, bedLinenAlert: { type: 'short', capacity: 2, required: 4 } }} onToggleReady={noop} />);
  expect(screen.getByText('Linge de lit insuffisant : 2 couchages pour 4 pers.')).toBeInTheDocument();
  rerender(<ReservationCard reservation={BASE} onToggleReady={noop} />);
  expect(screen.queryByText(/Linge de lit/)).not.toBeInTheDocument();
});

test('the SAS button and the tick are both in the line, once each', () => {
  render(<ReservationCard reservation={BASE} onToggleReady={noop} onOpenSas={noop} />);
  expect(screen.getAllByRole('button', { name: 'Accueil' })).toHaveLength(1);
  expect(within(screen.getByTestId('planning-line')).getAllByRole('checkbox')).toHaveLength(1);
});
