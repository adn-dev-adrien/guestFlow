const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb } = require('./testDb');
const optionsModel = require('../domains/catalogue/models/optionsModel');
const { availablePushChannels } = require('../domains/emails/utils/pushChannels');

// specs/options/option-purchase-reminder.md rules 1, 13.
test('the switch round-trips, is off by default, and a save that does not send it keeps it', () => {
  const model = optionsModel.buildModel(testDb());
  const { id } = model.create({ title: 'Planche apéro', price: 14 });
  assert.equal(model.list().find((o) => o.id === Number(id)).purchaseReminder, 0);
  model.update(id, { title: 'Planche apéro', purchaseReminder: true });
  model.update(id, { title: 'Planche apéro', price: 15 });
  assert.equal(model.list().find((o) => o.id === Number(id)).purchaseReminder, 1);
  assert.deepEqual(model.purchaseReminderOptions(), [{ id: Number(id), title: 'Planche apéro' }]);
  model.update(id, { title: 'Planche apéro', purchaseReminder: false });
  assert.deepEqual(model.purchaseReminderOptions(), []);
});

test('the channel « Achats à prévoir » is offered to the user', () => {
  assert.equal(availablePushChannels().find((c) => c.key === 'purchaseReminder').label, 'Achats à prévoir');
});
