// specs/linen/bathrobe-stay-option.md rules 8-10 — the towels page is one page for two articles: an answer exists only for an article the page offered,
// and a count only when the operator typed it (otherwise the server's own stands).
import { expect, test } from 'vitest';
import buildArrivalDraft from '../arrivalDraft';

const base = { activeKeys: ['intro', 'linenOffers', 'recap'], linenShown: ['bathLinen', 'bathrobe'] };

test('the answers and the typed counts ride the draft; no amount', () => {
  const draft = buildArrivalDraft({ ...base, bathLinenAdded: true, bathrobeAdded: true, bathLinenPersons: 3, bathrobeCount: 2 });
  expect([draft.bathLinenAdded, draft.bathLinenPersons, draft.bathrobeAdded, draft.bathrobeCount]).toEqual([true, 3, true, 2]);
  expect(JSON.stringify(draft)).not.toMatch(/amount|price|total/i);
});

test('an untouched count is not sent, nor the count of an article that was not added', () => {
  const draft = buildArrivalDraft({ ...base, bathLinenAdded: true, bathrobeAdded: false, bathrobeCount: 2 });
  expect(draft).not.toHaveProperty('bathLinenPersons');
  expect(draft).not.toHaveProperty('bathrobeCount');
  expect(draft.bathrobeAdded).toBe(false);
});

test('a page that did not run, or an article it did not offer, has no answer', () => {
  const none = buildArrivalDraft({ activeKeys: ['intro', 'recap'], linenShown: ['bathrobe'], bathrobeAdded: true, bathrobeCount: 2 });
  expect([none.bathLinenAdded, none.bathrobeAdded]).toEqual([undefined, undefined]);
  const one = buildArrivalDraft({ ...base, linenShown: ['bathrobe'], bathLinenAdded: true, bathrobeAdded: true });
  expect([one.bathLinenAdded, one.bathrobeAdded]).toEqual([undefined, true]);
});

test('the bathrobe is one of the upsells « Offrir » can give away', () => {
  const draft = buildArrivalDraft({ ...base, bathrobeAdded: true, offered: new Set(['bathrobe', 'cleaning']) });
  expect(draft.offered).toEqual([{ kind: 'upsell', key: 'cleaning' }, { kind: 'upsell', key: 'bathrobe' }]);
});
