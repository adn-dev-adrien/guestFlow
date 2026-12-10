// specs/accounting/accounting-books-the-money-collected.md rule 19 (D-L2-12) — the journal card of a tourist tax that fell after it was collected: a
// zero-money entry, named for what it is, with no « share of the stay » and the stay's revenue account credited.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { JournalEntryCard } from '../AccountingPage';

const FALL = {
  // date-literal-ok: fixture data drawn as given; nothing compares it with today
  reservationId: 22348, kind: 'taxFall', direction: 'taxFall', day: 10, month: 12, year: 2026, paidDate: '2026-12-10',
  libelle: 'JEAN DUPONT', encaissementTtc: 2.4, finalPrice: 600, stayShare: null, balanced: true, client: { firstName: 'Jean', lastName: 'Dupont' },
  platform: { platform: null, gross: null, net: null, commission: null }, sumDebits: 2.4, sumCredits: 2.4,
  lines: [
    { type: 'tax_pass_through', compte: '46710000', accountLabel: 'Taxe de séjour', libelle: 'JEAN DUPONT', debit: 2.4, credit: null },
    { type: 'revenue', compte: '70600000', accountLabel: 'Hébergement', libelle: 'JEAN DUPONT', debit: null, credit: 2.18 },
    { type: 'vat', compte: '44571100', accountLabel: 'TVA 10 %', libelle: 'JEAN DUPONT', debit: null, credit: 0.22 },
  ],
};

test('rule 19: a settled tax fall reads « Taxe de séjour ajustée », without encaissement and without « % du séjour »', () => {
  render(<MemoryRouter><JournalEntryCard entry={FALL} canOpenReservation /></MemoryRouter>);
  expect(screen.getByText('Taxe de séjour ajustée')).toBeInTheDocument();
  expect(screen.getByText('Sans encaissement')).toBeInTheDocument();
  expect(screen.queryByText(/% du séjour/)).not.toBeInTheDocument();
  expect(screen.getByText('Équilibré')).toBeInTheDocument();
});
