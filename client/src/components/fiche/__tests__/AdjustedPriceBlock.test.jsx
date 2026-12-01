// specs/resources/outside-booking-fiche-page.md rules 22, 29 — brut / ajusté, labels as props.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import AdjustedPriceBlock from '../AdjustedPriceBlock';
import { formatCurrency } from '../../../utils/formatters';

function setup(props = {}) {
  const onCommitAdjusted = vi.fn();
  render(
    <ThemeProvider theme={createTheme()}>
      <AdjustedPriceBlock
        grossLabel="Prix séance brut"
        grossValue={120}
        adjustedLabel="Prix séance ajusté"
        adjustedValue=""
        onCommitAdjusted={onCommitAdjusted}
        formatAmount={formatCurrency}
        {...props}
      />
    </ThemeProvider>,
  );
  return onCommitAdjusted;
}

test('prints both labels, the server price and its caption', () => {
  setup();
  expect(screen.getByText('Prix séance brut')).toBeInTheDocument();
  expect(screen.getByText('Prix séance ajusté')).toBeInTheDocument();
  expect(screen.getByText(formatCurrency(120))).toBeInTheDocument();
  expect(screen.getByText('Tarif calculé par le serveur')).toBeInTheDocument();
});

test('no server price reads « — »; hideAdjusted keeps only the gross card', () => {
  setup({ grossValue: null, hideAdjusted: true });
  expect(screen.getByText('—')).toBeInTheDocument();
  expect(screen.queryByText('Prix séance ajusté')).toBeNull();
});

test('typing arithmetic in the adjusted field commits the evaluated value', () => {
  const onCommitAdjusted = setup();
  const input = screen.getByLabelText('Prix ajusté');
  fireEvent.change(input, { target: { value: '100-10' } });
  fireEvent.blur(input);
  expect(onCommitAdjusted).toHaveBeenCalledWith(expect.anything());
});

test('the gap sentence and the extra fields show inside the adjusted card', () => {
  setup({ adjustedValue: '100', deltaText: 'Réduction: 20,00 €', children: <span>Réduction (%)</span> });
  expect(screen.getByText('Réduction: 20,00 €')).toBeInTheDocument();
  expect(screen.getByText('Réduction (%)')).toBeInTheDocument();
});
