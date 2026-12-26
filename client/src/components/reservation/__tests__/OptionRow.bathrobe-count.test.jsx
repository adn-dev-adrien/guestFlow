// specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis — the bathrobe's field holds the stay's units (the server's
// default, « Revenir à N »), the bath sessions' units beside it, and a row of session units alone can take stay bathrobes.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import OptionRow from '../OptionRow';
import { ReservationFormProvider } from '../ReservationFormContext';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const ROBE = { id: 40, title: 'Peignoir', price: 5, priceType: 'per_stay', autoEnabled: 0, countsAsBathrobe: 1 };
const LINE = { optionId: 40, quantity: 3, totalPrice: 15, countFollowsParty: 1, stayCount: 3, sessionsCount: 0, countDefault: 3, countMax: 6 };

function renderRow(line, overrides = {}) {
  const ctx = makeMockContext({
    propertyOptions: [ROBE],
    quantityPersons: 4,
    maxGuestsAllowed: 6,
    form: { selectedOptions: [{ ...LINE, ...line }], customOptions: [], selectedResources: [] },
    ...overrides,
  });
  render(<ReservationFormProvider value={ctx}><OptionRow opt={ROBE} /></ReservationFormProvider>);
  return ctx;
}
const commit = (value) => {
  const input = screen.getByLabelText('Peignoirs');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};

test('shows the stay count the server computed and sends a typed one as the stay part', () => {
  const ctx = renderRow({});
  expect(screen.getByLabelText('Peignoirs').value).toBe('3');
  commit('2');
  expect(ctx.setOptionStayCount).toHaveBeenCalledWith(40, 2);
  expect(screen.queryByRole('button', { name: /Revenir à/ })).toBeNull();
});

test('a typed count offers « Revenir à N », the server default', () => {
  const ctx = renderRow({ countFollowsParty: 0, stayCount: 2, quantity: 2 });
  fireEvent.click(screen.getByRole('button', { name: 'Revenir à 3' }));
  expect(ctx.setOptionFollowsParty).toHaveBeenCalledWith(40);
});

test('the sessions\' units are named beside the field and are not in it', () => {
  renderRow({ quantity: 6, stayCount: 3, sessionsCount: 3 });
  expect(screen.getByLabelText('Peignoirs').value).toBe('3');
  expect(screen.getByText('+ 3 pour les séances')).toBeTruthy();
});

test('a row of session units alone shows 0 and lets the operator add stay bathrobes', () => {
  const ctx = renderRow({ quantity: 3, stayCount: 0, sessionsCount: 3, countFollowsParty: 0 });
  expect(screen.getByLabelText('Peignoirs').value).toBe('0');
  fireEvent.click(screen.getByRole('button', { name: 'Augmenter' }));
  expect(ctx.setOptionStayCount).toHaveBeenCalledWith(40, 1);
});

test('a typed count the party left behind is flagged by the server and applied by the arrows', () => {
  const alert = { optionId: 40, title: 'Peignoir', kind: 'persons', typed: 2, reference: 3, current: 4, label: 'Saisi pour 3 personnes, groupe : 4', applyLabel: 'Appliquer 3', applyCount: 3 };
  const ctx = renderRow({ countFollowsParty: 0, stayCount: 2, quantity: 2 }, { pricingQuote: { typedCountAlerts: [alert] } });
  expect(screen.getByLabelText('Peignoirs').getAttribute('aria-invalid')).toBe('true');
  expect(screen.queryByRole('button', { name: 'Revenir à 3' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Appliquer 3' }));
  expect(ctx.setOptionFollowsParty).toHaveBeenCalledWith(40);
});
