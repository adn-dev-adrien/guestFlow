// specs/payments/quote-full-or-installments.md rules 1-2 — « Règlement des séjours directs »: two switches with the one-line consequence of each
// position, sending the two booleans; nothing is computed here: the acompte lines are the server's (`derived.depositRule.general`, settings-fewer-fields rule 9).
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import SettingsDirectPaymentSection from '../SettingsDirectPaymentSection';

const DEPOSIT_RULE = {
  on: 'L’acompte de chaque logement s’applique (réglé dans la fiche du logement).',
  off: 'Aucun acompte : le séjour est réglé en une fois, dès que les dates sont prises.',
};

const renderSection = (values, props = {}) => {
  const onChange = vi.fn();
  render(
    <ThemeProvider theme={theme}>
      <SettingsDirectPaymentSection values={values} onChange={onChange} depositRule={DEPOSIT_RULE} {...props} />
    </ThemeProvider>,
  );
  return onChange;
};

test('the card is named and carries the two switches', () => {
  renderSection({ depositEnabled: false, quoteInstallmentsEnabled: false });
  expect(screen.getByText('Règlement des séjours directs')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Acompte' })).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois sur les devis' })).toBeInTheDocument();
});

test('acompte off: the consequence says the stay is paid in one go, as soon as the dates are taken', () => {
  renderSection({ depositEnabled: false, quoteInstallmentsEnabled: false });
  expect(screen.getByRole('switch', { name: 'Acompte' })).not.toBeChecked();
  expect(screen.getByText('Aucun acompte : le séjour est réglé en une fois, dès que les dates sont prises.')).toBeInTheDocument();
});

test('acompte on: the consequence points to the logement\'s own setting', () => {
  renderSection({ depositEnabled: true, quoteInstallmentsEnabled: false });
  expect(screen.getByRole('switch', { name: 'Acompte' })).toBeChecked();
  expect(screen.getByText('L’acompte de chaque logement s’applique (réglé dans la fiche du logement).')).toBeInTheDocument();
});

test('installments: the consequence follows the switch', () => {
  const { rerender } = render(
    <ThemeProvider theme={theme}>
      <SettingsDirectPaymentSection values={{ depositEnabled: false, quoteInstallmentsEnabled: false }} onChange={() => {}} />
    </ThemeProvider>,
  );
  expect(screen.getByText('Le devis ne propose que le paiement intégral.')).toBeInTheDocument();
  rerender(
    <ThemeProvider theme={theme}>
      <SettingsDirectPaymentSection values={{ depositEnabled: false, quoteInstallmentsEnabled: true }} onChange={() => {}} />
    </ThemeProvider>,
  );
  expect(screen.getByText(/Le devis propose deux façons de régler/)).toBeInTheDocument();
});

test('a switch sends its own key and the new boolean', () => {
  const onChange = renderSection({ depositEnabled: false, quoteInstallmentsEnabled: false });
  fireEvent.click(screen.getByRole('switch', { name: 'Acompte' }));
  expect(onChange).toHaveBeenLastCalledWith('depositEnabled', true);
  fireEvent.click(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois sur les devis' }));
  expect(onChange).toHaveBeenLastCalledWith('quoteInstallmentsEnabled', true);
});

test('disabled while the page loads or saves', () => {
  renderSection({ depositEnabled: true, quoteInstallmentsEnabled: true }, { disabled: true });
  expect(screen.getByRole('switch', { name: 'Acompte' })).toBeDisabled();
  expect(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois sur les devis' })).toBeDisabled();
});

test('without values both switches read off', () => {
  renderSection(undefined);
  expect(screen.getByRole('switch', { name: 'Acompte' })).not.toBeChecked();
  expect(screen.getByRole('switch', { name: 'Proposer le paiement en plusieurs fois sur les devis' })).not.toBeChecked();
});
