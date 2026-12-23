// specs/platforms/airbnb-contact-userscript.md rule 20 — the banner block says whether the fiche's client has a phone.
const test = require('node:test');
const assert = require('node:assert/strict');

const { mail, setup } = require('./serviceFixtures');

for (const hasPhone of [true, false]) {
  test(`rule 20: the banner's JSON carries clientHasPhone = ${hasPhone}`, async () => {
    const { service } = setup([mail()], { clientHasPhone: (id) => (id === 22326 ? hasPhone : !hasPhone) });
    await service.runPass();
    const block = JSON.parse(JSON.stringify(service.blockFor(22326)));
    assert.equal(block.clientHasPhone, hasPhone);
  });
}
