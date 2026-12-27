// specs/reservations/reservation-fiche-declutter.md rule 25 — the caption under a line never ends on a dangling « · ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import { CoverageFrame } from '../SummaryRows';

const frame = (coverage) => render(
  <ThemeProvider theme={theme}><CoverageFrame coverage={coverage} captionPrefix="3 nuits"><span>Prix hébergement</span></CoverageFrame></ThemeProvider>,
);

test('rule 25 — paid by an installment plan (no payment named): « 3 nuits » alone', () => {
  frame({ lineId: 1, state: 'paid', settledCents: 100, totalCents: 100, payments: [] });
  expect(screen.getByText('3 nuits').textContent).toBe('3 nuits');
});

test('rule 25 — a payment named follows the separator', () => {
  frame({ lineId: 1, state: 'paid', settledCents: 100, totalCents: 100, payments: [{ label: 'CB', paidAt: '2026-12-12' }] }); // date-literal-ok: a stored date, only formatted
  expect(screen.getByText(/^3 nuits · CB · 12\/12$/)).toBeInTheDocument();
});
