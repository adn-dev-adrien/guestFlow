// specs/settings/settings-fewer-fields.md rule 25 (settings-3) — the Wi-Fi typed on the property sheet and in the assistant has
// no reader; the two fields leave the API, the stored columns stay untouched until the next release drops them.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { startApp } = require('./inputShapeApp');

let app;
let admin;
let url;

test.before(async () => {
  app = await startApp();
  admin = await app.login('admin@shape.test');
  url = `/api/properties/${app.ids.property}/arrival-facts`;
});
test.after(async () => { if (app) await app.stop(); });

test('rule 25 — the arrival facts carry no Wi-Fi: not read back, not written, a stored one left alone', async () => {
  const rw = new Database(app.dbPath);
  rw.prepare("INSERT OR IGNORE INTO property_arrival_facts (propertyId) VALUES (?)").run(app.ids.property);
  rw.prepare("UPDATE property_arrival_facts SET wifiName = 'Kept', wifiPasswordEncrypted = 'kept' WHERE propertyId = ?").run(app.ids.property);
  rw.close();
  const res = await app.call(admin, 'PUT', url, { address: 'Rue', wifiName: 'Typed', wifiPassword: 'typed' });
  assert.equal(res.status, 200);
  assert.equal('wifiName' in res.json, false);
  assert.equal('hasWifiPassword' in res.json, false);
  const [row] = app.readDb('SELECT wifiName, wifiPasswordEncrypted AS pw FROM property_arrival_facts WHERE propertyId = ?', app.ids.property);
  assert.deepEqual(row, { wifiName: 'Kept', pw: 'kept' });
  const onboarding = (await app.call(admin, 'GET', '/api/onboarding')).json;
  const p = onboarding.emails.properties.find((x) => x.id === app.ids.property);
  assert.equal('wifiName' in p, false);
  assert.equal('hasWifiPassword' in p, false);
});
