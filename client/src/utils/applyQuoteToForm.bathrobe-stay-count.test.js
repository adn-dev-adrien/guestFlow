// specs/linen/bathrobe-stay-option.md §10 « The preview is the save » — the fiche sends the bathrobe's STAY part beside the row's quantity, so the server adds the sessions' units once:
// the quote's stay part comes back on the line and rides the next quote and the save; an ordinary line sends none.
import { expect, test } from 'vitest';
import { applyQuoteToForm } from './applyQuoteToForm';
import { selectedOptionsPayload } from './ficheQuoteBody';

const quote = {
  optionLines: [{
    optionId: 40, quantity: 5, totalPrice: 50, countFollowsParty: 0, stayCount: 2, sessionsCount: 3, countDefault: 4, countMax: 6,
  }],
  resourceLines: [],
};

test('the stay part of a quote rides the next request, beside the quantity the quote echoed', () => {
  const form = applyQuoteToForm({ customPrice: '', selectedOptions: [{ optionId: 40, quantity: 2, countFollowsParty: 0 }], customOptions: [], selectedResources: [] }, quote);
  const [line] = selectedOptionsPayload(form, [{ id: 40 }]);
  expect([line.quantity, line.stayCount, line.countFollowsParty]).toEqual([5, 2, 0]);
});

test('a line the quote gave no stay part (an ordinary option, a stored row not quoted yet) sends none', () => {
  const [line] = selectedOptionsPayload({ selectedOptions: [{ optionId: 40, quantity: 2, countFollowsParty: 0 }] }, [{ id: 40 }]);
  expect(line).not.toHaveProperty('stayCount');
});
