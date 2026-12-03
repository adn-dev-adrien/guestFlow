// specs/linen/bathrobe-stay-option.md rules 4, 5, 7 — the note's bathrobe field is the fiche's: the stay's units, flagged when the party left a typed
// count behind, « Revenir à N » (the server's default) when it is typed.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import MidStayNoteDialog from '../MidStayNoteDialog';
import { ReservationFormProvider } from '../ReservationFormContext';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const ROBE = { id: 40, title: 'Peignoir', price: 5, priceType: 'per_stay', autoEnabled: 0, displayToClient: 1, countsAsBathrobe: 1 };
const LINE = {
  optionId: 40, quantity: 3, totalPrice: 15, countFollowsParty: 1, stayCount: 3, sessionsCount: 0, countDefault: 3, countMax: 6,
};
const ALERT = {
  optionId: 40, title: 'Peignoir', kind: 'persons', typed: 2, reference: 3, current: 4, label: 'Saisi pour 3 personnes, groupe : 4', applyLabel: 'Appliquer 4', applyCount: 4,
};

function renderDialog(line, pricingQuote = { midStayExtrasLines: [] }) {
  const ctx = makeMockContext({
    editingReservationId: 7,
    quantityPersons: 4,
    maxGuestsAllowed: 6,
    propertyOptions: [ROBE],
    pricingQuote,
    form: { selectedOptions: line ? [{ ...LINE, ...line }] : [], customOptions: [], selectedResources: [] },
  });
  render(
    <ReservationFormProvider value={ctx}>
      <MidStayNoteDialog open onClose={vi.fn()} pendingLines={[]} onSettle={vi.fn()} onSellOnly={vi.fn()} />
    </ReservationFormProvider>,
  );
  return ctx;
}

test('a stay bathrobe count the party left behind is flagged, and the arrows apply the default', () => {
  const ctx = renderDialog({ countFollowsParty: 0, stayCount: 2, quantity: 2 }, { midStayExtrasLines: [], typedCountAlerts: [ALERT] });
  expect(screen.getByLabelText('Peignoirs').getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText('Saisi pour 3 personnes, groupe : 4')).toBeTruthy();
  expect(screen.queryByText(/Revenir à/)).toBeNull();
  fireEvent.click(screen.getAllByLabelText('Appliquer 4').find((el) => el.tagName === 'BUTTON'));
  expect(ctx.setOptionFollowsParty).toHaveBeenCalledWith(40);
});

test('a typed count (not flagged) offers « Revenir à N »; a count that follows the party offers nothing', () => {
  const ctx = renderDialog({ countFollowsParty: 0, stayCount: 2, quantity: 2 });
  fireEvent.click(screen.getByText('Revenir à 3'));
  expect(ctx.setOptionFollowsParty).toHaveBeenCalledWith(40);
});

test('an untouched count shows no revert, and a typed number goes through the stay count', () => {
  const ctx = renderDialog({});
  expect(screen.queryByText(/Revenir à/)).toBeNull();
  const input = screen.getByLabelText('Peignoirs');
  expect(input.value).toBe('3');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '5' } });
  fireEvent.blur(input);
  expect(ctx.setOptionStayCount).toHaveBeenCalledWith(40, 5);
});

test('a bathrobe not on the note yet is added by typing a count', () => {
  const ctx = renderDialog(null);
  const input = screen.getByLabelText('Peignoirs');
  expect(input.value).toBe('0');
  fireEvent.click(input.closest('.MuiFormControl-root').querySelector('button[aria-label="Augmenter"]'));
  expect(ctx.setOptionEnabled).toHaveBeenCalledWith(40, true);
  expect(ctx.setOptionStayCount).toHaveBeenCalledWith(40, 1);
});
