// specs/resources/outside-booking-fiche-page.md rules 22-23, 27 — the summary primitives.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import { SummaryCard, SummaryRow, SummaryGroupLabel, OfferButton, OfferedAmount } from '../SummaryRows';
import { formatCurrency } from '../../../utils/formatters';

const wrap = (ui) => render(<ThemeProvider theme={createTheme()}>{ui}</ThemeProvider>);

test('SummaryCard prints the title, the subtitle, the notice and its rows', () => {
  wrap(<SummaryCard subtitle="Bain nordique" topNotice={<p>avis</p>}><SummaryRow label="Prix séance" amount={100} /></SummaryCard>);
  expect(screen.getByText('Résumé tarifaire')).toBeInTheDocument();
  expect(screen.getByText('Bain nordique')).toBeInTheDocument();
  expect(screen.getByText('avis')).toBeInTheDocument();
  expect(screen.getByText('Prix séance')).toBeInTheDocument();
});

test('SummaryRow prints the sign and the absolute amount', () => {
  wrap(<SummaryRow label="Remboursements" amount={-12.5} sign="− " />);
  expect(screen.getByText(`− ${formatCurrency(12.5)}`)).toBeInTheDocument();
});

test('SummaryGroupLabel prints the caption', () => {
  wrap(<SummaryGroupLabel>Options</SummaryGroupLabel>);
  expect(screen.getByText('Options')).toBeInTheDocument();
});

test('OfferButton toggles « Offrir » / « ✓ Offert », takes a custom label, and is a plain button', async () => {
  const onClick = vi.fn();
  const { rerender } = wrap(<OfferButton offered={false} onClick={onClick} />);
  await userEvent.click(screen.getByRole('button', { name: 'Offrir' }));
  expect(onClick).toHaveBeenCalledTimes(1);
  rerender(<ThemeProvider theme={createTheme()}><OfferButton offered onClick={onClick} /></ThemeProvider>);
  expect(screen.getByRole('button', { name: '✓ Offert' })).toBeInTheDocument();
  rerender(<ThemeProvider theme={createTheme()}><OfferButton offered={false} label="Comprise" onClick={onClick} /></ThemeProvider>);
  expect(screen.getByRole('button', { name: 'Comprise' })).toBeInTheDocument();
});

test('a held SummaryCard states why; the offer button takes the held flag as disabled', () => {
  wrap(<SummaryCard subtitle="x" held heldReason="Fiche à relire."><OfferButton offered={false} onClick={() => {}} disabled /></SummaryCard>);
  expect(screen.getByRole('button', { name: 'Offrir' })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Fiche à relire.');
});

test('OfferedAmount strikes the amount through when offered', () => {
  wrap(<OfferedAmount amount={30} offered />);
  expect(screen.getByText(formatCurrency(30))).toHaveStyle({ textDecoration: 'line-through' });
});
