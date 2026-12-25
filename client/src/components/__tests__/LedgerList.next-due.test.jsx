// specs/reservations/reservation-fiche-declutter.md rule 11 — only the button of `nextDueKey` is filled; the other actions stay outlined, an undo stays text.
import React from 'react';
import { render, screen } from '@testing-library/react';
import LedgerList from '../LedgerList';

const NONE = { editable: false, mode: 'none', min: null, max: null, reason: null };
const row = (key, label, action, state = 'due') => ({
  key, label, amount: 100, state, tone: state === 'paid' ? 'done' : 'due', stateLabel: state === 'paid' ? 'Perçu' : 'À percevoir', action, amountEdit: NONE, detail: null,
});
const ROWS = [
  row('deposit', 'Acompte', { kind: 'undo', label: 'Annuler' }, 'paid'),
  row('balance', 'Solde', { kind: 'mark', label: 'Encaisser' }),
  row('complement', 'Complément', { kind: 'mark', label: 'Encaisser' }),
];
const button = (name) => screen.getByRole('button', { name });

test('the next due row is the only filled button', () => {
  render(<LedgerList rows={ROWS} formatAmount={(n) => `${n} €`} nextDueKey="balance" />);
  expect(button('Encaisser : Solde')).toHaveClass('MuiButton-contained');
  expect(button('Encaisser : Complément')).toHaveClass('MuiButton-outlined');
  expect(button('Annuler : Acompte')).toHaveClass('MuiButton-text');
});

test('without a next due key every button stays outlined', () => {
  render(<LedgerList rows={ROWS} formatAmount={(n) => `${n} €`} />);
  expect(button('Encaisser : Solde')).toHaveClass('MuiButton-outlined');
});

test('a row the server flags hidden is not drawn (rule 23)', () => {
  render(<LedgerList rows={[{ ...ROWS[0], hidden: true }, ROWS[1]]} formatAmount={(n) => `${n} €`} />);
  expect(screen.queryByText('Acompte')).toBeNull();
  expect(screen.getByText('Solde')).toBeInTheDocument();
});
