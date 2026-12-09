/**
 * The estate's guest-facing facts, which are GuestFlow's (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 1): the contacts every place shows and the destination
 * the « Venir au domaine » card opens, typed once in Réglages › Établissement. Read here through the core's settings model bound to the plugin's database, never written.
 */

const sdk = require('../sdk');

const models = new WeakMap();

/** The core settings model on `db`; null while the database has no `app_settings` table. */
function settingsOn(db) {
  let model = models.get(db);
  if (!model) {
    try {
      model = sdk.coreModule('settingsModel').create(db);
    } catch {
      return null;
    }
    models.set(db, model);
  }
  return model;
}

/** Rule 3 — the list every lodging and every bath shows as its `contacts`: `[{ name, role, phone, whatsapp, email }]`, in the operator's order. */
function guestContactsOf(db) {
  const settings = settingsOn(db);
  return settings ? settings.guestContacts() : [];
}

/** Rule 8 — `{ name, position, placeId }` as typed in Réglages (each '' when not set); `comeToEstate.destinationOf` judges it. */
function destinationOf(db) {
  const settings = settingsOn(db);
  return settings ? settings.destination() : { name: '', position: '', placeId: '' };
}

module.exports = { guestContactsOf, destinationOf };
