// specs/resources/outside-booking-fiche-page.md rules 22-23 — the fiche frame: columns, summary, history slot, sticky bar.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import FicheLayout from '../FicheLayout';
import { setViewport, resetViewport } from '../../__tests__/viewportFixture';

afterEach(resetViewport);

const wrap = (ui) => render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);

test('draws the left column, the summary and the history slot', () => {
  wrap(<FicheLayout summary={<aside>résumé</aside>} history={<section>historique</section>}><div>cartes</div></FicheLayout>);
  expect(screen.getByText('cartes')).toBeInTheDocument();
  expect(screen.getByText('résumé')).toBeInTheDocument();
  expect(screen.getByText('historique')).toBeInTheDocument();
});

test('no history, no headline: nothing else is drawn', () => {
  wrap(<FicheLayout summary={<aside>résumé</aside>}><div>cartes</div></FicheLayout>);
  expect(screen.queryByText('historique')).toBeNull();
  expect(screen.queryByText('Total de la séance')).toBeNull();
});

test('a headline puts the server figure in the sticky bar below lg', () => {
  setViewport(390);
  wrap(<FicheLayout summary={<aside>résumé</aside>} headline={{ label: 'Total de la séance', amount: 100 }}><div>cartes</div></FicheLayout>);
  expect(screen.getByText('Total de la séance')).toBeInTheDocument();
});
