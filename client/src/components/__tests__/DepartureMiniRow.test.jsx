import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import DepartureMiniRow from '../DepartureMiniRow';

// specs/planning/planning-two-views.md rules 9, 10 — the departure is one line: time, guest, grey line, the « Parti » tick, SAS
// button; the cleaning alert stays on the closed line, the handover note opens with it.

const BASE = {
  id: 200,
  clientId: 77,
  firstName: 'M.',
  lastName: 'Martin',
  propertyName: 'Studio',
  platform: 'booking',
  checkOutTime: '10:00',
  checkOutDone: false,
  notes: 'Note privée à ignorer côté départ',
};

function noop() {}

test('the line shows the time, the guest and the grey line (property · platform)', () => {
  render(<DepartureMiniRow reservation={BASE} onToggleDone={noop} />);
  expect(screen.getByText('10:00')).toBeInTheDocument();
  expect(screen.getByText('M. Martin')).toBeInTheDocument();
  expect(screen.getByText('Studio · Booking')).toBeInTheDocument();
});

test('the time defaults to 10:00', () => {
  render(<DepartureMiniRow reservation={{ ...BASE, checkOutTime: undefined }} onToggleDone={noop} />);
  expect(screen.getByText('10:00')).toBeInTheDocument();
});

test('the stay notes are not on the departure', () => {
  render(<DepartureMiniRow reservation={BASE} onToggleDone={noop} onOpenReservation={noop} />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(screen.queryByText(/Note privée/)).not.toBeInTheDocument();
});

test('the cleaning alert is a « Ménage : … » badge, absent without cleaningDisplay', () => {
  const { rerender } = render(<DepartureMiniRow reservation={BASE} onToggleDone={noop} alertInfo={{ type: 'red', cleaningDisplay: '2 h' }} />);
  expect(screen.getByText('Ménage : 2 h')).toBeInTheDocument();
  rerender(<DepartureMiniRow reservation={BASE} onToggleDone={noop} alertInfo={{ type: 'red' }} />);
  expect(screen.queryByText(/Ménage/)).not.toBeInTheDocument();
});

test('alertInfo.explanation is a badge', () => {
  render(<DepartureMiniRow reservation={BASE} onToggleDone={noop} alertInfo={{ type: 'blue', explanation: 'Arrivée à 14 h' }} />);
  expect(screen.getByText('Arrivée à 14 h')).toBeInTheDocument();
});

test('the handover note opens with the line and is absent when empty', () => {
  const { rerender } = render(<DepartureMiniRow reservation={{ ...BASE, departureHandoverNote: 'Clé sous le pot' }} onToggleDone={noop} />);
  expect(screen.queryByText('Clé sous le pot')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(screen.getByText('Clé sous le pot')).toBeInTheDocument();
  rerender(<DepartureMiniRow reservation={BASE} onToggleDone={noop} />);
  expect(screen.queryByRole('button', { expanded: false })).not.toBeInTheDocument();
});

test('the links are in the detail, and only with their handlers', () => {
  const onOpenReservation = vi.fn();
  const onOpenClient = vi.fn();
  render(<DepartureMiniRow reservation={BASE} onToggleDone={noop} onOpenReservation={onOpenReservation} onOpenClient={onOpenClient} />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la fiche' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fiche client' }));
  expect(onOpenReservation).toHaveBeenCalledWith(200);
  expect(onOpenClient).toHaveBeenCalledWith(77);
});

test('SAS button — opens the departure SAS and stays a clickable ✓ once done', () => {
  const onOpenSas = vi.fn();
  const { unmount } = render(<DepartureMiniRow reservation={BASE} onToggleDone={noop} onOpenSas={onOpenSas} />);
  fireEvent.click(screen.getByRole('button', { name: 'Départ' }));
  expect(onOpenSas).toHaveBeenCalledWith(200);
  unmount();
  render(<DepartureMiniRow reservation={{ ...BASE, departureSasDoneAt: '2026-06-13 11:00:00' }} onToggleDone={noop} onOpenSas={onOpenSas} />);
  expect(screen.getByRole('button', { name: 'Revoir le départ' })).not.toBeDisabled();
});

test.each([
  ['done', "Check-out déjà effectué — modification réservée à l'administrateur"],
  ['past', 'Check-out passé — seuls les check-out du jour sont modifiables'],
])('SAS button — departureSasLock=%s disables it with its tooltip', (reason, label) => {
  const onOpenSas = vi.fn();
  render(<DepartureMiniRow reservation={{ ...BASE, departureSasLock: reason }} onToggleDone={noop} onOpenSas={onOpenSas} />);
  const sasBtn = screen.getByRole('button', { name: label });
  expect(sasBtn).toBeDisabled();
  fireEvent.click(sasBtn);
  expect(onOpenSas).not.toHaveBeenCalled();
});

test('the departure tick is labelled with the guest and toggles', () => {
  const onToggleDone = vi.fn();
  render(<DepartureMiniRow reservation={BASE} onToggleDone={onToggleDone} />);
  const tick = screen.getByRole('checkbox', { name: 'Valider le départ : M. Martin' });
  fireEvent.click(tick);
  expect(onToggleDone).toHaveBeenCalledWith(BASE);
});

test('a departed stay reads as ticked', () => {
  render(<DepartureMiniRow reservation={{ ...BASE, checkOutDone: true }} onToggleDone={noop} />);
  expect(screen.getByRole('checkbox', { name: 'Départ validé : M. Martin' })).toHaveAttribute('aria-checked', 'true');
});

test('« Parti » tick — checkOutStatusEditable=false disables it with the day tooltip', () => {
  render(<DepartureMiniRow reservation={{ ...BASE, checkOutStatusEditable: false }} onToggleDone={noop} />);
  expect(screen.getByRole('checkbox', { name: /Statut modifiable uniquement le jour du départ/ })).toBeDisabled();
});
