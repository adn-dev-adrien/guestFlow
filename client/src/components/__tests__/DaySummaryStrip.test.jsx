// specs/planning/dashboard-day-strip-and-key-figures.md rules 6, 8 — the strip draws the server's four counts as given.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import DaySummaryStrip from '../DaySummaryStrip';

const SUMMARY = [
  { key: 'arrivals', label: 'Arrivées', count: 2, caption: '0 faite · 2 à venir' },
  { key: 'departures', label: 'Départs', count: 0, caption: 'aucun' },
  { key: 'inHouse', label: 'Séjours en cours', count: 3, caption: 'sur 4 logements' },
  { key: 'guests', label: 'Sur place', count: 7, caption: 'personnes ce soir' },
];
const renderStrip = (summary) => render(<ThemeProvider theme={theme}><DaySummaryStrip summary={summary} /></ThemeProvider>);

test('draws the four tiles with the server words, static (no button)', () => {
  renderStrip(SUMMARY);
  expect(screen.getAllByTestId('kpi-tile')).toHaveLength(4);
  expect(screen.getByText('Arrivées')).toBeInTheDocument();
  expect(screen.getByText('0 faite · 2 à venir')).toBeInTheDocument();
  expect(screen.getByText('aucun')).toBeInTheDocument();
  expect(screen.getByText('7')).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('an empty or absent summary draws nothing', () => {
  const { container } = renderStrip([]);
  expect(container).toBeEmptyDOMElement();
});
