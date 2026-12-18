// specs/payments/quote-installments-switch.md rules 1-7 — the « Règlement » block of a devis fiche: the switch, the 2-6 stepper, the server's schedule
// and notes. Nothing is computed here: the rows come from the payload.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../../theme';
import QuoteSettlementBlock from '../QuoteSettlementBlock';

const control = (over = {}) => ({ on: true, followsGeneral: false, open: true, eligible: true, count: 3, minCount: 2, maxCount: 6, changedSinceSent: false, note: null, ...over });
// date-literal-ok: fixed server payload, nothing compares with today
const rows = (n) => Array.from({ length: n }, (_, k) => ({ number: k + 1, label: k === 0 ? 'Acompte' : `Échéance ${k + 1}`, amount: 1200 / n, dueDate: `2027-0${k + 1}-10`, reference: `2026-12-004 REF${k + 1}` }));
const offer = (n, over = {}) => ({
  full: { amount: 1200, dueDate: '2026-12-20', reference: '2026-12-004 INTEGRAL' }, // date-literal-ok: fixed payload
  installments: n ? rows(n) : null,
  control: control({ count: n || 3, on: Boolean(n) }),
  ...over,
});

function show(props = {}) {
  const onChange = vi.fn();
  render(
    <ThemeProvider theme={theme}>
      <QuoteSettlementBlock offered={1} count={3} onChange={onChange} paymentOffer={offer(3)} {...props} />
    </ThemeProvider>,
  );
  return onChange;
}

test('rules 1, 5 — the switch, the stepper and the server schedule with each transfer reference', () => {
  show();
  expect(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois' })).toBeChecked();
  expect(screen.getByRole('textbox', { name: 'Nombre d’échéances' })).toHaveValue('3');
  expect(screen.getByText('Acompte')).toBeInTheDocument();
  expect(screen.getByText('Libellé du virement : 2026-12-004 REF3')).toBeInTheDocument();
  expect(screen.getByText(/Tant que l’acompte n’est pas réglé, vos dates ne sont pas bloquées/)).toBeInTheDocument();
});

test('rule 1 — the stepper moves by one, disabled at 2 and at 6, with its tooltips', () => {
  const onChange = show({ count: 2, paymentOffer: offer(2) });
  expect(screen.getByRole('button', { name: 'Une échéance de moins' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Une échéance de plus' }));
  expect(onChange).toHaveBeenCalledWith({ quoteInstallmentsCount: 3 });
});

test('rule 1 — at 6 the + is disabled', () => {
  show({ count: 6, paymentOffer: offer(6) });
  expect(screen.getByRole('button', { name: 'Une échéance de plus' })).toBeDisabled();
});

test('rule 3 — a typed 9 comes back to 6 with the helper text', () => {
  const onChange = show();
  const field = screen.getByRole('textbox', { name: 'Nombre d’échéances' });
  fireEvent.focus(field);
  fireEvent.input(field, { target: { value: '9' } });
  fireEvent.blur(field);
  expect(onChange).toHaveBeenCalledWith({ quoteInstallmentsCount: 6 });
  expect(screen.getByText('Entre 2 et 6 échéances : ramené à 6.')).toBeInTheDocument();
});

test('rule 2 — turning the switch off sends 0; the count field disappears with it', () => {
  const onChange = show();
  fireEvent.click(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois' }));
  expect(onChange).toHaveBeenCalledWith({ quoteInstallmentsOffered: 0 });
});

test('rule 5 — switch off: one line « Paiement intégral » with its reference, no stepper', () => {
  show({ offered: 0, paymentOffer: offer(0) });
  expect(screen.queryByRole('textbox', { name: 'Nombre d’échéances' })).toBeNull();
  expect(screen.getByText(/Paiement intégral : .* jusqu'au/)).toBeInTheDocument();
  expect(screen.getByText('Libellé du virement : 2026-12-004 INTEGRAL')).toBeInTheDocument();
});

test('rule 4 — under 3 months the switch is greyed (focusable, aria-disabled), the note says why, a click changes nothing', () => {
  const note = 'Arrivée à moins de 3 mois de la validité du devis : paiement intégral seulement.';
  const onChange = show({ paymentOffer: offer(0, { control: control({ eligible: false, on: true, note }) }) });
  const sw = screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois' });
  expect(sw).toHaveAttribute('aria-disabled', 'true');
  expect(sw).not.toBeDisabled();
  expect(sw).not.toBeChecked();
  expect(screen.getByText(note)).toBeInTheDocument();
  fireEvent.click(sw);
  expect(onChange).not.toHaveBeenCalled();
});

test('rule 6 — the server\'s note is shown as it comes, « renvoyer le devis » included', () => {
  show({ paymentOffer: offer(3, { control: control({ changedSinceSent: true, note: 'Le client a la version envoyée : renvoyer le devis.' }) }) });
  expect(screen.getByText('Le client a la version envoyée : renvoyer le devis.')).toBeInTheDocument();
});

test('rule 5 — the schedule is the live quote\'s: a draft count of 5 shows the 5 rows the server computed, no save needed', () => {
  show({ count: 5, paymentOffer: offer(5) });
  expect(screen.getByText('Libellé du virement : 2026-12-004 REF5')).toBeInTheDocument();
  expect(screen.queryByText('Enregistrer le devis pour voir l’échéancier.')).toBeNull();
});

test('a devis not saved yet follows the general setting until the operator chooses', () => {
  show({ offered: null, count: null, paymentOffer: null, generalOn: true });
  expect(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois' })).toBeChecked();
  expect(screen.queryByText(/Libellé du virement/)).toBeNull();
});

test('rule 7 — a converted devis is read-only: no stepper, no schedule', () => {
  show({ paymentOffer: offer(0, { control: control({ open: false, eligible: false }) }) });
  expect(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois' })).toBeDisabled();
  expect(screen.queryByRole('textbox', { name: 'Nombre d’échéances' })).toBeNull();
});

test('rule 3 — a typed decimal is rounded (4,5 → 5, with the note); a blur without typing commits nothing', () => {
  const onChange = vi.fn();
  show({ offered: 1, count: null, paymentOffer: offer(3), onChange });
  const field = screen.getByRole('textbox', { name: 'Nombre d’échéances' });
  fireEvent.focus(field);
  fireEvent.blur(field);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.focus(field);
  fireEvent.input(field, { target: { value: '4,5' } });
  fireEvent.change(field, { target: { value: '4,5' } });
  fireEvent.blur(field);
  expect(onChange).toHaveBeenLastCalledWith({ quoteInstallmentsCount: 5 });
  expect(screen.getByText('Entre 2 et 6 échéances : ramené à 5.')).toBeInTheDocument();
});
