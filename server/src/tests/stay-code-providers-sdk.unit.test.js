// specs/platforms/airbnb-scheduled-messages.md §4.1 (SDK 2.94.0) — the two providers the guest app and a platform plugin hand each other through the core:
// `stayCodeResolver` (the stay a platform's confirmation code names) and `stayCodeLink` (the guest's link carrying it). One per instance, a missing
// member refused, handed out only while the declaring plugin is live.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const coreServices = require('../plugins/sdk/coreServices');

const reset = () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
};
const RESOLVER = { resolve: () => 12, refresh: async () => {} };
const LINK = { urlFor: (propertyId, code) => `https://app.example.com/a/${code}` };

for (const [name, declare, read, provider, members] of [
  ['stay code resolver', 'stayCodeResolver', 'stayCodeResolver', RESOLVER, ['resolve', 'refresh']],
  ['stay code link', 'stayCodeLink', 'stayCodeLink', LINK, ['urlFor']],
]) {
  test(`the ${name} is declared by one plugin only, with its members, and handed out while that plugin is live`, () => {
    reset();
    assert.equal(coreServices[read](), null);
    const owner = createContext('owner', {});
    assert.throws(() => owner[declare](null), new RegExp(`lacks "${members[0]}"`));
    members.forEach((member) => {
      assert.throws(() => owner[declare]({ ...provider, [member]: undefined }), new RegExp(`lacks "${member}"`));
    });
    owner[declare](provider);
    assert.equal(coreServices[read](), provider);
    assert.throws(() => createContext('other', {})[declare](provider), /already declared by owner/);
    registry.configure({ isActive: (id) => id !== 'owner', allows: () => true });
    assert.equal(coreServices[read](), null, 'a plugin switched off hands out nothing');
  });
}
