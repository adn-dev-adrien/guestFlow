// specs/payments/fiche-payment-coverage.md rules 7-9 — a line of the summary shows what paid it: a paid line is tinted with its payment named under it, a partly paid line says how much,
// and picking a payment in the chips marks the lines it paid and mutes the others; picking it again clears the choice.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import { SummaryCard, SummaryRow, CoverageFrame } from '../SummaryRows';
import PaymentCoverageChips from '../PaymentCoverageChips';

const card = { paymentKey: 'standalone-payment:2', label: 'CB', paidAt: '2026-12-12', amountCents: 800 };  // date-literal-ok: pure function over stored dates, nothing compares them with today
const voucher = { paymentKey: 'standalone-payment:1', label: 'Bon BN-2412', paidAt: '2026-12-08', amountCents: 4500 };  // date-literal-ok: pure function over stored dates, nothing compares them with today
const cash = { paymentKey: 'standalone-payment:3', label: 'Espèces', paidAt: '2026-12-12', amountCents: 2000 };  // date-literal-ok: pure function over stored dates, nothing compares them with today

const session = {
  lineId: 1, state: 'paid', settledCents: 4500, totalCents: 4500, payments: [voucher],
};
const towels = {
  lineId: 2, state: 'paid', settledCents: 800, totalCents: 800, payments: [card],
};
const drink = {
  lineId: 3, state: 'partial', settledCents: 2000, totalCents: 3500, payments: [cash],
};
const unpaid = {
  lineId: 4, state: 'none', settledCents: 0, totalCents: 600, payments: [],
};
const offered = {
  lineId: 5, state: 'offered', settledCents: 0, totalCents: 400, payments: [],
};
const PAYMENTS = [{ ...voucher, lineIds: [1] }, { ...card, lineIds: [2] }, { ...cash, lineIds: [3] }];

function summary() {
  return render(
    <ThemeProvider theme={theme}>
      <SummaryCard subtitle="Bain nordique">
        <SummaryRow label="Séance" amount={45} coverage={session} />
        <SummaryRow label="Serviettes" amount={8} coverage={towels} />
        <SummaryRow label="Boisson" amount={35} coverage={drink} />
        <SummaryRow label="Thé" amount={6} coverage={unpaid} />
        <SummaryRow label="Offert" amount={4} coverage={offered} />
        <SummaryRow label="Total HT" amount={80} />
        <PaymentCoverageChips payments={PAYMENTS} />
      </SummaryCard>
    </ThemeProvider>,
  );
}

const lineOf = (label) => screen.getByText(label).closest('[data-coverage]');

test('rules 7-8 — a paid line is marked paid and names its payment, date included', () => {
  summary();
  expect(lineOf('Séance')).toHaveAttribute('data-coverage', 'paid');
  expect(within(lineOf('Séance')).getByText('Bon BN-2412 · 08/12')).toBeInTheDocument();
  expect(within(lineOf('Serviettes')).getByText('CB · 12/12')).toBeInTheDocument();
});

test('rule 7 — a partly paid line says « 20,00 € sur 35,00 € » with its payment, and is not marked paid', () => {
  summary();
  const line = lineOf('Boisson');
  expect(line).toHaveAttribute('data-coverage', 'partial');
  expect(line.textContent).toMatch(/20,00\s€ sur 35,00\s€ · Espèces · 12\/12/);
});

test('rule 7 — an unpaid or offered line has no caption; a row without coverage is a plain row', () => {
  summary();
  expect(lineOf('Thé').textContent).toBe('Thé6,00 €');
  expect(lineOf('Offert').textContent).toBe('Offert4,00 €');
  expect(screen.getByText('Total HT').closest('[data-coverage]')).toBeNull();
});

test('rule 8 — two payments on one line read joined', () => {
  render(
    <ThemeProvider theme={theme}>
      <CoverageFrame coverage={{ ...session, payments: [voucher, card] }}><span>Ligne</span></CoverageFrame>
    </ThemeProvider>,
  );
  expect(screen.getByText('Bon BN-2412 · 08/12 + CB · 12/12')).toBeInTheDocument();
});

test('rule 9 — one chip per payment, with its date and amount', () => {
  summary();
  const chips = screen.getAllByRole('button').map((b) => b.textContent);
  expect(chips).toEqual(['Bon BN-2412 · 08/12 · 45,00 €', 'CB · 12/12 · 8,00 €', 'Espèces · 12/12 · 20,00 €']);
});

test('rule 9 — picking a chip marks the lines it paid and mutes the others; picking it again clears', async () => {
  summary();
  const chip = screen.getByRole('button', { name: /^CB · 12\/12/ });
  expect(chip).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(chip);
  expect(chip).toHaveAttribute('aria-pressed', 'true');
  expect(lineOf('Serviettes')).toHaveAttribute('data-picked', 'true');
  expect(lineOf('Serviettes')).toHaveStyle({ opacity: '1' });
  ['Séance', 'Boisson', 'Thé', 'Offert'].forEach((label) => {
    expect(lineOf(label)).not.toHaveAttribute('data-picked');
    expect(lineOf(label)).toHaveStyle({ opacity: '0.45' });
  });
  await userEvent.click(chip);
  expect(chip).toHaveAttribute('aria-pressed', 'false');
  ['Séance', 'Serviettes', 'Boisson'].forEach((label) => expect(lineOf(label)).toHaveStyle({ opacity: '1' }));
});

test('rule 9 — picking another chip changes the selection, and the totals are never muted', async () => {
  summary();
  await userEvent.click(screen.getByRole('button', { name: /^Bon BN-2412/ }));
  await userEvent.click(screen.getByRole('button', { name: /^Espèces/ }));
  expect(screen.getByRole('button', { name: /^Bon BN-2412/ })).toHaveAttribute('aria-pressed', 'false');
  expect(lineOf('Boisson')).toHaveAttribute('data-picked', 'true');
  expect(lineOf('Séance')).toHaveStyle({ opacity: '0.45' });
  expect(screen.getByText('Total HT').parentElement.parentElement).not.toHaveStyle({ opacity: '0.45' });
});

test('rule 9 — a payment that disappears leaves no selection behind', async () => {
  const { rerender } = summary();
  await userEvent.click(screen.getByRole('button', { name: /^CB/ }));
  rerender(
    <ThemeProvider theme={theme}>
      <SummaryCard subtitle="Bain nordique">
        <SummaryRow label="Séance" amount={45} coverage={session} />
        <PaymentCoverageChips payments={[{ ...voucher, lineIds: [1] }]} />
      </SummaryCard>
    </ThemeProvider>,
  );
  expect(lineOf('Séance')).toHaveStyle({ opacity: '1' });
});

test('no payment, no chips', () => {
  render(<ThemeProvider theme={theme}><SummaryCard subtitle="x"><PaymentCoverageChips payments={[]} /></SummaryCard></ThemeProvider>);
  expect(screen.queryByText('Paiements')).toBeNull();
});
