// specs/reservations/reservation-fiche-declutter.md rules 12, 13, 22 — the summary of a reservation ends on « Reste à percevoir » and « Encaisser · <row> <amount> »,
// both the server's (`ledger.closing`, `nextDueKey`); the payment lines it used to repeat are in « Finance ». A quote keeps them.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import PricingSummary from '../PricingSummary';
import { setViewport, resetViewport } from './viewportFixture';

afterEach(resetViewport);

const QUOTE = { finalPrice: 907.2, totalPrice: 907.2, touristTaxTotal: 0, depositAmount: 100, balanceAmount: 807.2, nightlyBreakdown: [], payments: [] };
const FORM = { platform: 'direct', depositAmount: 100, balanceAmount: 807.2, cautionAmount: 500, depositPaid: 1, cautionReceived: 1 };
const LEDGER = { closing: { label: 'Reste à percevoir', amount: 807.2, tone: 'due' }, nextDueKey: 'balance', rows: [{ key: 'balance', label: 'Solde', amount: 807.2 }] };
const view = (props = {}) => render(<PricingSummary quote={QUOTE} form={FORM} offeredOptionIds={new Set()} onToggleExtraGuestOffered={vi.fn()} {...props} />);

test('a reservation: « Reste à percevoir », its amount and the filled button; no acompte, solde or caution line', async () => {
  setViewport(1300);
  const onClick = vi.fn();
  view({ ledger: LEDGER, collect: { label: 'Encaisser · Solde 807,20 €', onClick } });
  expect(screen.getByTestId('summary-due')).toHaveTextContent(/Reste à percevoir.*807,20/);
  await userEvent.click(screen.getByRole('button', { name: 'Encaisser · Solde 807,20 €' }));
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Acompte')).not.toBeInTheDocument();
  expect(screen.queryByText('Solde')).not.toBeInTheDocument();
  expect(screen.queryByText('Caution')).not.toBeInTheDocument();
  expect(screen.queryByText('Caution reçue')).not.toBeInTheDocument();
});

test('below lg the button is the sticky bar\'s, not the summary\'s', () => {
  setViewport(390);
  view({ ledger: LEDGER, collect: { label: 'Encaisser · Solde 807,20 €', onClick: vi.fn() } });
  expect(screen.queryByRole('button', { name: /^Encaisser/ })).not.toBeInTheDocument();
  expect(screen.queryByTestId('summary-due')).not.toBeInTheDocument(); // the bar says « Reste à percevoir » (declutter rule 26)
});

test('nothing to collect: the closing says so, no button', () => {
  setViewport(1300);
  view({ ledger: { closing: { label: 'Tout est perçu', amount: null, tone: 'done' }, nextDueKey: null, rows: [] }, collect: null });
  expect(screen.getByTestId('summary-due')).toHaveTextContent('Tout est perçu');
  expect(screen.queryByRole('button', { name: /^Encaisser/ })).not.toBeInTheDocument();
});

test('a quote keeps the acompte, the solde and the caution', () => {
  setViewport(1300);
  view();
  expect(screen.getByText('Acompte')).toBeInTheDocument();
  expect(screen.getByText('Solde')).toBeInTheDocument();
  expect(screen.getByText('Caution')).toBeInTheDocument();
  expect(screen.queryByTestId('summary-due')).not.toBeInTheDocument();
});

test('the closing is green only when all is paid', () => {
  setViewport(1300);
  const closing = (tone) => ({ closing: { label: `closing ${tone}`, amount: null, tone }, nextDueKey: null, rows: [] });
  const { unmount } = view({ ledger: closing('done') });
  const green = getComputedStyle(screen.getByText('closing done')).color;
  unmount();
  view({ ledger: closing('muted') });
  expect(getComputedStyle(screen.getByText('closing muted')).color).not.toBe(green);
});
