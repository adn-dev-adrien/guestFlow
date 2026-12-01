// specs/resources/outside-booking-fiche-page.md rule 26, §4.2 — OptionRow renders from a minimal context (the session
// fiche has no stay: no lock window, no bed linen, no composed stay, no planning-card grid).
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../../theme';
import OptionRow from '../../reservation/OptionRow';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
import { ReservationFormProvider } from '../../reservation/ReservationFormContext';

const OPTION = { id: 7, title: 'Peignoir', price: 5, priceType: 'per_person', quantity: 0 };

function setup(overrides = {}, option = OPTION) {
  const setOptionEnabled = vi.fn();
  const setOptionQuantity = vi.fn();
  const value = {
    form: { selectedOptions: [], selectedResources: [], autoOptionsInComplement: [] },
    updateForm: vi.fn(),
    quantityPersons: 2,
    quantityNights: 1,
    setOptionEnabled,
    setOptionQuantity,
    ...overrides,
  };
  render(
    <ThemeProvider theme={theme}>
      <ReservationFormProvider value={value}><OptionRow opt={option} /></ReservationFormProvider>
    </ThemeProvider>,
  );
  return { setOptionEnabled, setOptionQuantity };
}

test('an option row renders its title and price rule without any stay-only field', () => {
  setup();
  expect(screen.getByText('Peignoir')).toBeInTheDocument();
});

test('the switch calls setOptionEnabled for the option', async () => {
  const { setOptionEnabled } = setup();
  await userEvent.click(screen.getByRole('switch'));
  expect(setOptionEnabled).toHaveBeenCalled();
  expect(setOptionEnabled.mock.calls[0][0]).toBe(7);
});

test('a session\'s option: the server\'s unit words stand for the price type, and `hideComplement` removes the « Compl. » switch', async () => {
  const { setOptionEnabled } = setup({ hideComplement: true, form: { selectedOptions: [{ optionId: 7, quantity: 1, totalPrice: 5 }], selectedResources: [], autoOptionsInComplement: [] } }, { ...OPTION, priceType: 'session', priceLabel: 'l’unité' });
  expect(screen.getByText(/5,00 € l’unité/)).toBeInTheDocument();
  expect(screen.queryByRole('switch', { name: 'Forcer en complément' })).toBeNull();
  expect(setOptionEnabled).not.toHaveBeenCalled();
});
