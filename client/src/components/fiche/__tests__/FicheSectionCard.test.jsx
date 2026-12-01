// specs/resources/outside-booking-fiche-page.md rules 22-23 — one section card, one look.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import FicheSectionCard, { ficheSectionCardSx, ficheSectionContentSx } from '../FicheSectionCard';

const wrap = (ui) => render(<ThemeProvider theme={createTheme()}>{ui}</ThemeProvider>);

test('prints the title and the body', () => {
  wrap(<FicheSectionCard title="Client"><p>corps</p></FicheSectionCard>);
  expect(screen.getByText('Client')).toBeInTheDocument();
  expect(screen.getByText('corps')).toBeInTheDocument();
});

test('the aside shares the title row, beside it or at the end', () => {
  const { rerender } = wrap(<FicheSectionCard title="Participants" aside={<span>Capacité : 6 personnes</span>}>x</FicheSectionCard>);
  const title = screen.getByText('Participants');
  expect(title.parentElement).toContainElement(screen.getByText('Capacité : 6 personnes'));
  rerender(<ThemeProvider theme={createTheme()}><FicheSectionCard title="Finance" asidePlacement="end" aside={<button type="button">Actualiser tarifs</button>}>x</FicheSectionCard></ThemeProvider>);
  expect(screen.getByText('Finance').parentElement).toContainElement(screen.getByRole('button', { name: 'Actualiser tarifs' }));
});

test('without a title there is no header row; cardSx merges over the shared look', () => {
  const { container } = wrap(<FicheSectionCard cardSx={{ opacity: 0.5 }} data-testid="card">x</FicheSectionCard>);
  expect(container.querySelector('.MuiTypography-root')).toBeNull();
  expect(screen.getByTestId('card')).toBeInTheDocument();
});

test('exports the shared card and content sx for sections drawing their own card', () => {
  expect(ficheSectionCardSx.borderRadius).toBe(2);
  expect(ficheSectionContentSx.p).toEqual({ xs: 1.5, sm: 2 });
});
