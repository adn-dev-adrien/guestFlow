// specs/reservations/reservation-fiche-declutter.md rule 25 — the reading cards: facts named « Dates » / « Composition » (never the card's own title again), « Modifier » on the title line.
import React from 'react';
import { render, screen } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import GuestsBedsSection from '../reservation/GuestsBedsSection';
import { ReservationFormProvider } from '../reservation/ReservationFormContext';

const ctx = {
  formSectionCardSx: {}, lockedSectionSx: {}, formSectionContentSx: {},
  form: { adults: 2, children: 1, teens: 0, babies: 0 },
  updateForm: () => {}, maxGuestsAllowed: 4, maxBabiesAllowed: 2, exceedsGuestsCapacity: false, exceedsBabiesCapacity: false, guestsCount: 3,
  reservationId: 5, isDevisMode: false, isReservationLocked: false, formReadOnly: false,
};

test('rule 25 — « Voyageurs » reads « Composition », « Modifier » shares the title row, the capacity sits in the body', () => {
  render(<ReservationFormProvider value={ctx}><GuestsBedsSection /></ReservationFormProvider>);
  expect(screen.getAllByText('Voyageurs')).toHaveLength(1);
  expect(screen.getByText('Composition')).toBeInTheDocument();
  const modify = screen.getByRole('button', { name: 'Modifier' });
  expect(modify.parentElement).toContainElement(screen.getByText('Voyageurs'));
  expect(modify.parentElement).not.toContainElement(screen.getByText(/Capacité/));
});

test('rule 25 — the stay card names its date fact « Dates » and the bar contributions have no « Action de plugin » label', () => {
  const root = path.resolve(__dirname, '../..');
  expect(fs.readFileSync(path.join(root, 'components/reservation/StaySection.jsx'), 'utf8')).toContain("label: 'Dates'");
  expect(fs.readFileSync(path.join(root, 'pages/reservation/deriveFicheView.jsx'), 'utf8')).not.toMatch(/label: 'Action de plugin'/);
});
