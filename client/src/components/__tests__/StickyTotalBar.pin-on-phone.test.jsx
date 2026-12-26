// specs/reservations/domain-privatization.md rule 35 — a composed stay pins one band on a phone: the total bar scrolls with the page.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import StickyTotalBar from '../StickyTotalBar';
import { setViewport, resetViewport } from './viewportFixture';

afterEach(resetViewport);

const bar = (props) => render(
  <ThemeProvider theme={theme}>
    <StickyTotalBar label="Total du séjour" amount={1985} sheetTitle="Résumé tarifaire" {...props}><p>Détail</p></StickyTotalBar>
  </ThemeProvider>,
);

test('pinOnPhone={false} leaves the bar in the flow on a phone', () => {
  setViewport(390);
  bar({ pinOnPhone: false });
  expect(getComputedStyle(screen.getByRole('button')).position).toBe('static');
});

test('pinOnPhone={false} changes nothing from sm up, and the default pins on a phone', () => {
  setViewport(900);
  bar({ pinOnPhone: false, showBelow: 'xl' });
  expect(getComputedStyle(screen.getByRole('button')).position).toBe('sticky');
  resetViewport();
  document.body.innerHTML = '';
  setViewport(390);
  bar({});
  expect(getComputedStyle(screen.getByRole('button')).position).toBe('sticky');
});
