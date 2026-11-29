// specs/reservations/domain-privatization.md rules 16, 18 — the composed stay's detail: the server's lines, one tax row per property read from
// `touristTax.perProperty` (label, detail and amount as the server wrote them), and the information lines; nothing is computed here.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';

import CompositionLines from '../CompositionLines';

const composition = {
  lines: [{ key: 'property-1', label: 'Estiva', detail: '2 nuits · saison moyenne', amount: 400, tag: 'Occupé' }],
  touristTax: {
    total: 18,
    perProperty: [{ propertyId: 1, label: 'Taxe de séjour — Estiva', detail: '6 adultes × 2 nuits × 1,50 €', amount: 18 }],
  },
  info: ['Granja : 3 nuits minimum'],
};

const show = (props = {}) => render(<ThemeProvider theme={theme}><CompositionLines composition={composition} {...props} /></ThemeProvider>);

test('draws the lines, one tax row per property under the label the server wrote, and the information lines', () => {
  show();
  const box = within(screen.getByTestId('composition-lines'));
  expect(box.getByText('Estiva')).toBeInTheDocument();
  expect(box.getByText('2 nuits · saison moyenne')).toBeInTheDocument();
  expect(box.getByText('Taxe de séjour — Estiva')).toBeInTheDocument();
  expect(box.getByText('6 adultes × 2 nuits × 1,50 €')).toBeInTheDocument();
  expect(box.getByText('Granja : 3 nuits minimum')).toBeInTheDocument();
});

test('draws nothing for a composition with no line, no tax row and no information', () => {
  const { container } = show({ composition: { lines: [], touristTax: { total: 0, perProperty: [] }, info: [] } });
  expect(container.querySelector('[data-testid="composition-lines"]')).toBeNull();
});
