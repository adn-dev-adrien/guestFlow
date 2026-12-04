// specs/sas/sas-arrival-total-server-side.md rules 4-7 — the arrival draft: intent only, one object for
// the preview and the commit.
import buildArrivalDraft from '../arrivalDraft';

test('rules 6-7 — linen by item, kept lines by row, each with its gesture; no amount anywhere', () => {
  const draft = buildArrivalDraft({
    activeKeys: ['intro', 'linenItems', 'cleaning', 'recap'],
    missingBed: { 1: 2, 3: 0 },
    keptLines: [{ customOptionId: 41, label: 'Ancien article' }],
    cleaningAdded: true,
    offered: new Set(['bed:1', 'kept:41', 'option:5', 'extraGuests:0', 'cleaning', 'dep:2']),
  });
  expect(draft.linenItems).toEqual([{ itemId: 1, qty: 2, offered: true }]);
  expect(draft.keptLines).toEqual([{ customOptionId: 41, offered: true }]);
  expect(draft.cleaningAdded).toBe(true);
  // specs/pricing/pricing-components.md rule 14 — one « Offrir » input: the upsells, then the lines.
  expect(draft.offered).toEqual([{ kind: 'upsell', key: 'cleaning' }, { kind: 'option', id: 5 }, { kind: 'extraGuests', id: 0 }]);
  expect(draft).not.toHaveProperty('cleaningOffered');
  expect(draft).not.toHaveProperty('offeredExtras');
  expect(JSON.stringify(draft)).not.toMatch(/amount|price|total/i);
});

test('rule 4 — a page that did not run leaves its field undefined (tri-state)', () => {
  const draft = buildArrivalDraft({ activeKeys: ['intro', 'recap'], cleaningAdded: true, bathLinenAdded: true });
  expect(draft.cleaningAdded).toBeUndefined();
  expect(draft.bathLinenAdded).toBeUndefined();
});
