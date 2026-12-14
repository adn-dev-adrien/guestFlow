// specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis — the pure count of the stay's bathrobes (the engine's reading is pinned by bathrobe-count.unit.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveBathrobeCount, bathrobeDefault } = require('../domains/pricing/utils/pricing/bathrobeCount');

const party = { adults: 2, teens: 1, persons: 5, maxGuests: 6 };

test('the default is adults + teens, at least 1', () => {
  assert.equal(bathrobeDefault({ adults: 2, teens: 1 }), 3);
  assert.equal(bathrobeDefault({ adults: 0, teens: 0 }), 1);
});

test('no count = the default and follows; the equal count follows; another is typed and bounded', () => {
  assert.deepEqual([resolveBathrobeCount({ ...party }).quantity, resolveBathrobeCount({ ...party }).countFollowsParty], [3, 1]);
  assert.equal(resolveBathrobeCount({ ...party, asked: 3 }).countFollowsParty, 1);
  assert.deepEqual([resolveBathrobeCount({ ...party, asked: 2 }).quantity, resolveBathrobeCount({ ...party, asked: 2 }).countFollowsParty], [2, 0]);
  assert.equal(resolveBathrobeCount({ ...party, asked: 99 }).quantity, 6);
  assert.equal(resolveBathrobeCount({ ...party, asked: 0 }).quantity, 0);
});

test('the sessions\' part is added to the stay part, never bounded with it', () => {
  const r = resolveBathrobeCount({ ...party, asked: 5, sessions: 3, follows: 0 });
  assert.deepEqual([r.quantity, r.stayCount, r.sessionsCount], [5, 2, 3]);
  assert.equal(resolveBathrobeCount({ ...party, asked: 3, sessions: 3, follows: 0 }).stayCount, 0);
});
