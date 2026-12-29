// specs/plugins/meetch-cancellation-insurance.md rule 39 — the journal card of an insurance commission, and of one given back.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { groupEntries, JournalEntryCard } from '../AccountingPage';

const ENTRY = {
  reservationId: 4, kind: 'insuranceCommission', direction: 'insuranceCommission', insuranceCommissionId: 7, reversed: false, day: 14, month: 12, year: 2026,
  paidDate: '2026-12-14', libelle: 'COMMISSION ASSURANCE JEANNE DURAND', encaissementTtc: 4.54, finalPrice: 0, stayShare: null, balanced: true, platform: { platform: null }, // date-literal-ok: an entry displayed as received, nothing compares it with today.
  sumDebits: 4.54, sumCredits: 4.54, standalone: null,
  lines: [{ type: 'other', compte: '46720000', accountLabel: 'Prime d’assurance annulation', libelle: 'x', debit: 4.54, credit: null }],
};
const show = (over) => render(<MemoryRouter><JournalEntryCard entry={{ ...ENTRY, ...over }} /></MemoryRouter>);

test('rule 39: the card names the commission, with no share of the stay', () => {
  show();
  expect(screen.getByText('Commission d’assurance')).toBeInTheDocument();
  expect(screen.getByText('Déduite de la prime due à l’assureur')).toBeInTheDocument();
  expect(screen.queryByText(/du séjour/)).not.toBeInTheDocument();
});

test('rule 39: one given back carries a minus and its reason', () => {
  show({ reversed: true });
  expect(screen.getByText(/^− 4,54/)).toBeInTheDocument();
  expect(screen.getByText('Baisse de la prime ou police annulée')).toBeInTheDocument();
});

test('two movements of one stay on one day keep apart', () => {
  const keys = groupEntries([ENTRY, { ...ENTRY, insuranceCommissionId: 8, reversed: true }]).map((b) => b.key);
  expect(new Set(keys).size).toBe(2);
});
