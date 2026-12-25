// specs/reservations/reservation-fiche-declutter.md rule 12 — below lg the bar carries the fiche's « Encaisser » beside the figure; the figure still opens the sheet.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import StickyTotalBar from '../StickyTotalBar';
import { setViewport, resetViewport } from './viewportFixture';

afterEach(resetViewport);

const bar = (action) => render(
  <ThemeProvider theme={theme}>
    <StickyTotalBar label="Reste à percevoir" amount={807.2} action={action} sheetTitle="Résumé tarifaire"><p>Détail complet</p></StickyTotalBar>
  </ThemeProvider>,
);

test('the button acts, the figure opens the sheet, and the two are separate controls', async () => {
  setViewport(390);
  const onClick = vi.fn();
  bar({ label: 'Encaisser · Solde 807,20 €', onClick });
  await userEvent.click(screen.getByRole('button', { name: 'Encaisser · Solde 807,20 €' }));
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Détail complet')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Reste à percevoir.*ouvrir le résumé tarifaire/ }));
  expect(await screen.findByText('Détail complet')).toBeInTheDocument();
});

test('without an action the bar is the single button it was', () => {
  setViewport(390);
  bar(null);
  expect(screen.getByTestId('sticky-total-bar').tagName).toBe('BUTTON');
});
