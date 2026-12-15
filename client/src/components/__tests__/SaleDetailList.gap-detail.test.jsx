// specs/sas/arrival-complement-gap-lines.md rule 6 — the sale detail list draws the server's arithmetic under a gap line of the arrival complement
// (« 2 × 8 € ») and does not repeat the quantity after its label.
import React from 'react';
import { render, screen } from '@testing-library/react';
import SaleDetailList from '../SaleDetailList';

const base = { kind: 'adjustment', sourceLabel: 'Fiche', status: 'dueAtArrival', statusLabel: 'À payer à l’arrivée', collectAt: 'arrival', momentLabel: 'À l’arrivée', movable: false, moments: [] };
const detail = {
  lines: [
    { ...base, ref: 'arrivalGap:gap:opt:3', label: 'Linge de toilette', detail: '2 × 8 €', quantity: 2, totalCents: 1600 },
    { ...base, ref: 'arrivalAdjustment', label: "Complément d'arrivée", quantity: null, totalCents: 500 },
    { ...base, kind: 'option', ref: 'option:7', label: 'Bière ronde', quantity: 5, totalCents: 2000 },
  ],
  groups: [],
  credits: [],
  totals: { totalCents: 4100, settledCents: 0, dueCents: 4100 },
};

test('a gap line shows its arithmetic under its label, without « × 2 » after the label', () => {
  render(<SaleDetailList detail={detail} />);
  expect(screen.getByText('Linge de toilette')).toBeInTheDocument();
  expect(screen.getByText('2 × 8 €')).toBeInTheDocument();
  expect(screen.queryByText('Linge de toilette × 2')).toBeNull();
});

test('a line without detail reads as before', () => {
  render(<SaleDetailList detail={detail} />);
  expect(screen.getByText('Bière ronde × 5')).toBeInTheDocument();
  expect(screen.getByText("Complément d'arrivée")).toBeInTheDocument();
});
