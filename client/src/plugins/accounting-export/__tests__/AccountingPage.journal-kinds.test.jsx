// specs/accounting/accountant-accounting-export.md rule 42 — the journal card names its kind, shows the « Pièce » the CSV carries, and claims no « share of the stay » for a sale outside one.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { JournalEntryCard } from '../AccountingPage';

const BASE = {
  reservationId: null, direction: 'sale', day: 14, month: 12, year: 2026, libelle: 'Camille Acheteur', encaissementTtc: 70, finalPrice: 0, stayShare: null, fraction: 1,
  balanced: true, platform: { platform: null }, sumDebits: 70, sumCredits: 70, standalone: null,
  lines: [{ type: 'client', compte: '411X', accountLabel: 'Client', libelle: 'x', debit: 70, credit: null }, { type: 'revenue', compte: '70600000', accountLabel: 'Ventes', libelle: 'x', debit: null, credit: 70 }],
};
const show = (over) => render(<MemoryRouter><JournalEntryCard entry={{ ...BASE, ...over }} /></MemoryRouter>);

test('a gift voucher: « Vente hors séjour », its label, its invoice number, no share of the stay', () => {
  show({ kind: 'standalone', standalone: { label: 'Bon cadeau BC-2026-0004', invoiceNumber: 'F-2026-022' } });
  expect(screen.getByText('Vente hors séjour')).toBeInTheDocument();
  expect(screen.getByText('Bon cadeau BC-2026-0004')).toBeInTheDocument();
  expect(screen.getByText('Pièce F-2026-022')).toBeInTheDocument();
  expect(screen.queryByText(/du séjour/)).not.toBeInTheDocument();
});

test('an installment reads « Échéance 3 » and shows the stay invoice number', () => {
  show({ reservationId: 4, kind: 'installment', installmentNumber: 3, invoiceNumber: 'F-2026-023', stayShare: 0.33, finalPrice: 1809 });
  expect(screen.getByText('Échéance 3')).toBeInTheDocument();
  expect(screen.getByText('Pièce F-2026-023')).toBeInTheDocument();
  expect(screen.getByText(/33 % du séjour/)).toBeInTheDocument();
});

test('a platform penalty has its own label and no share of the stay', () => {
  show({ reservationId: 4, kind: 'penalty' });
  expect(screen.getByText('Pénalité plateforme')).toBeInTheDocument();
  expect(screen.queryByText(/du séjour/)).not.toBeInTheDocument();
});

test('a counter sale whose label repeats the kind says it once', () => {
  show({ kind: 'standalone', standalone: { label: 'Vente hors séjour', invoiceNumber: 'F-2026-020' } });
  expect(screen.getAllByText('Vente hors séjour')).toHaveLength(1);
});
