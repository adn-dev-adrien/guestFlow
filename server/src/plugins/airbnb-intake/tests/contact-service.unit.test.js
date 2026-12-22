// specs/platforms/airbnb-contact-userscript.md rules 12–19 — matching the fiche and writing the client.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { TABLE_SQL, addContactColumns, buildContactModel } = require('../intakesModel');
const { createContactService } = require('../contactService');
const { CODE, MANAGE, PAGE_CO_TRAVELLER_RESIDENCE, PAGE_BOOKER_RESIDENCE, PAGE_NO_RESIDENCE } = require('./contactFixtures');

function setup({ rows = [{ id: 22326, clientId: 7, platform: 'Airbnb' }], client = { phone: '', city: '' }, shared = false } = {}) {
  const db = new Database(':memory:');
  db.exec(TABLE_SQL);
  addContactColumns(db);
  // date-literal-ok: a stored mail timestamp, nothing compares it with today
  db.prepare("INSERT INTO airbnb_intakes (messageId, receivedAt, confirmationCode, status) VALUES ('<m1>', '2026-12-20T10:00:00Z', ?, 'applied')").run(CODE);
  const writes = [];
  const service = createContactService({
    intakes: buildContactModel(db),
    findByCode: () => rows,
    clientOf: () => client,
    clientShared: () => shared,
    updateClient: (id, patch) => writes.push({ id, patch }),
  });
  const logged = () => db.prepare('SELECT contactReadAt, contactOutcome FROM airbnb_intakes').get();
  return { service, writes, logged };
}

const page = (text = PAGE_CO_TRAVELLER_RESIDENCE, manageText = MANAGE(), code = CODE) => ({ code, text, manageText });

test('the contact columns are added once, and a second run is harmless', () => {
  const db = new Database(':memory:');
  db.exec(TABLE_SQL);
  addContactColumns(db);
  assert.doesNotThrow(() => addContactColumns(db));
});

test('rule 12: no fiche with the code writes nothing and says so', () => {
  const { service, writes, logged } = setup({ rows: [] });
  const answer = service.handlePage(page());
  assert.deepEqual(answer, { status: 'refused', message: `Aucune fiche avec le code ${CODE} — mail Airbnb pas encore lu ?` });
  assert.equal(writes.length, 0);
  assert.equal(logged().contactOutcome, 'NO_FICHE');
});

test('rule 12: a fiche of another platform is not the fiche', () => {
  const { service, writes } = setup({ rows: [{ id: 5, clientId: 7, platform: 'Booking' }] });
  assert.equal(service.handlePage(page()).status, 'refused');
  assert.equal(writes.length, 0);
});

test('rule 14: a shared client, or none, is never written', () => {
  for (const options of [{ shared: true }, { rows: [{ id: 22326, clientId: null, platform: 'Airbnb' }] }]) {
    const { service, writes, logged } = setup(options);
    assert.deepEqual(service.handlePage(page()), { status: 'refused', message: 'Client partagé : téléphone à saisir à la main' });
    assert.equal(writes.length, 0);
    assert.equal(logged().contactOutcome, 'SHARED_CLIENT');
  }
});

test('rule 15: an empty phone gets the phone, the language and the city of the booker', () => {
  const { service, writes, logged } = setup();
  const answer = service.handlePage(page(PAGE_BOOKER_RESIDENCE.replace('HMZX4K7Q2T', CODE)));
  assert.deepEqual(writes, [{ id: 7, patch: { phone: '+33612345678', emailLanguage: 'en', city: 'Montréal' } }]);
  assert.deepEqual(answer, { status: 'applied', message: 'GuestFlow : téléphone ajouté à la fiche 22326 ✓ (langue : anglais, ville : Montréal)', reservationId: 22326 });
  assert.equal(logged().contactOutcome, 'applied');
  assert.ok(logged().contactReadAt);
});

test('rule 11: a co-traveller’s residence gives the language, never the city', () => {
  const { service, writes } = setup();
  service.handlePage(page());
  assert.deepEqual(writes[0].patch, { phone: '+33612345678', emailLanguage: 'fr' });
});

test('rule 10: no residence leaves the language untouched', () => {
  const { service, writes } = setup();
  service.handlePage(page(PAGE_NO_RESIDENCE));
  assert.deepEqual(writes[0].patch, { phone: '+33612345678' });
});

test('rule 15: a city already on the client is kept', () => {
  const { service, writes } = setup({ client: { phone: '', city: 'Nantes' } });
  service.handlePage(page(PAGE_BOOKER_RESIDENCE.replace('HMZX4K7Q2T', CODE)));
  assert.equal('city' in writes[0].patch, false);
});

test('rule 16: the same phone, written another way, is « déjà à jour »', () => {
  const { service, writes, logged } = setup({ client: { phone: '06 12 34 56 78', city: '' } });
  assert.deepEqual(service.handlePage(page()), { status: 'same', message: 'GuestFlow : déjà à jour', reservationId: 22326 });
  assert.equal(writes.length, 0);
  assert.equal(logged().contactOutcome, 'same');
});

test('rule 17: a different phone is never overwritten', () => {
  const { service, writes, logged } = setup({ client: { phone: '+33 6 99 99 99 99', city: '' } });
  assert.deepEqual(service.handlePage(page()), { status: 'refused', message: 'Téléphone différent sur la fiche : rien n’a été écrit' });
  assert.equal(writes.length, 0);
  assert.equal(logged().contactOutcome, 'PHONE_DIFFERENT');
});

test('edge: no phone dialog still gives the language and the city, and says the phone is missing', () => {
  const { service, writes } = setup();
  const answer = service.handlePage(page(PAGE_BOOKER_RESIDENCE.replace('HMZX4K7Q2T', CODE), ''));
  assert.deepEqual(writes[0].patch, { emailLanguage: 'en', city: 'Montréal' });
  assert.match(answer.message, /téléphone non trouvé sur la page/);
  assert.equal(answer.status, 'applied');
});

test('edge: no phone and nothing else to write is refused', () => {
  const { service, writes } = setup();
  assert.deepEqual(service.handlePage(page(PAGE_NO_RESIDENCE, '')), { status: 'refused', message: 'Téléphone non trouvé sur la page' });
  assert.equal(writes.length, 0);
});

test('rule 9: a refusal of the gate is logged with its code and writes nothing', () => {
  const { service, writes, logged } = setup();
  const answer = service.handlePage(page(PAGE_CO_TRAVELLER_RESIDENCE, MANAGE('Claire')));
  assert.equal(answer.message, 'Téléphone d’un autre voyageur ?');
  assert.equal(writes.length, 0);
  assert.equal(logged().contactOutcome, 'PHONE_OTHER_GUEST');
});

test('rule 18: a code no mail was read for logs nothing and does not fail', () => {
  const { service } = setup({ rows: [] });
  assert.equal(service.handlePage(page(PAGE_NO_RESIDENCE.replace(CODE, 'HMZX4K7Q2T'), '', 'HMZX4K7Q2T')).status, 'refused');
});

test('rule 15: a language the client already has is not written again', () => {
  const { service, writes } = setup({ client: { phone: '', city: 'Montréal', emailLanguage: 'en' } });
  const answer = service.handlePage(page(PAGE_BOOKER_RESIDENCE.replace('HMZX4K7Q2T', CODE), ''));
  assert.equal(writes.length, 0);
  assert.equal(answer.status, 'refused');
});
