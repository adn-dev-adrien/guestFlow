// specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis — the bathrobe's count belongs to the server: the quote's
// default, bounds, stay and sessions parts come back on the form line, and ride the next request as « follows / typed ».
import { expect, test } from 'vitest';
import { applyQuoteToForm } from './applyQuoteToForm';
import { selectedOptionsPayload } from './ficheQuoteBody';

const prev = { customPrice: '', selectedOptions: [{ optionId: 40, quantity: 1, countFollowsParty: 1 }], customOptions: [], selectedResources: [] };
const quote = {
  optionLines: [{
    optionId: 40, quantity: 6, totalPrice: 30, countFollowsParty: 1, stayCount: 3, sessionsCount: 3, countDefault: 3, countMax: 6,
  }],
  resourceLines: [],
};

test('the quote\'s count fields come back on the line', () => {
  const line = applyQuoteToForm(prev, quote).selectedOptions[0];
  expect([line.quantity, line.countFollowsParty, line.stayCount, line.sessionsCount, line.countDefault, line.countMax]).toEqual([6, 1, 3, 3, 3, 6]);
});

test('an ordinary line carries none of them', () => {
  const line = applyQuoteToForm({ ...prev, selectedOptions: [{ optionId: 9, quantity: 1 }] }, { optionLines: [{ optionId: 9, quantity: 1, totalPrice: 4 }], resourceLines: [] }).selectedOptions[0];
  expect(line).not.toHaveProperty('countFollowsParty');
  expect(line).not.toHaveProperty('stayCount');
});

test('the request says whether the count follows the party, only for a line that carries it', () => {
  const lines = selectedOptionsPayload({
    selectedOptions: [{ optionId: 40, quantity: 2, countFollowsParty: 0 }, { optionId: 9, quantity: 1 }],
  }, [{ id: 40 }, { id: 9 }]);
  expect(lines[0].countFollowsParty).toBe(0);
  expect(lines[1]).not.toHaveProperty('countFollowsParty');
});
