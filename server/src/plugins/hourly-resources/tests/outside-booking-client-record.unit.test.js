// specs/resources/outside-booking-client-record.md rules 1-4, 11-14b — an outside booking always points to a client record, and that client has an e-mail (a session of before today
// excepted); the site, « Mon bain » and the vouchers find or make the client by e-mail; the visitors already stored get one by a one-time migration.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { visitorsToClients } = require('../migrations');

const { db } = fx;
const bath = fx.newResource({ hourlyExternalWeekendDayRate: 70, hourlyExternalWeekendEveningRate: 90 });
const day = (n) => new Date(Date.parse(`${fx.DAY}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let slot = 0;
// A different day for every booking: the bath holds one session at a time.
const nextDay = () => {
  slot += 1;
  let candidate = day(slot);
  // The bath has no weekend rate in this suite: weekdays only.
  while ([0, 6].includes(new Date(`${candidate}T12:00:00Z`).getUTCDay())) { slot += 1; candidate = day(slot); }
  return candidate;
};
const client = (over = {}) => fx.newClient({ firstName: 'Anne', lastName: 'Durand', email: 'anne.durand@example.test', ...over });
const clientRow = (id) => db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
const historyOf = (id) => db.prepare('SELECT * FROM client_history WHERE clientId = ? ORDER BY id').all(id).map((row) => ({ ...row, changes: JSON.parse(row.changesJson) }));
const draft = (over = {}) => ({
  resourceId: bath, date: nextDay(), startTime: '10:00', endTime: '11:00', clientId: client(), ...over,
});

test('rule 1 — an outside booking without a client record is refused, nothing stored', () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get().n;
  for (const clientId of [undefined, null, '']) {
    const out = fx.bookings.createBooking(draft({ clientId }));
    assert.deepEqual([out.status, out.code, out.error, out.field], [400, 'CLIENT_REQUIRED', 'Choisissez ou créez le client de la séance.', 'client'], JSON.stringify(clientId));
  }
  assert.equal(fx.bookings.createBooking(draft({ clientId: 999999 })).status, 404, 'an unknown client is the usual 404');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get().n, before);
});

test('rule 2 — clientName and clientPhone are no longer written', () => {
  const made = fx.bookings.createBooking(draft({ clientName: 'Visiteur', clientPhone: '0600000000' }));
  assert.equal(made.ok, true, JSON.stringify(made));
  const stored = fx.bookings.rawById(made.id);
  assert.deepEqual([stored.clientName, stored.clientPhone], [null, null]);
  assert.equal(fx.bookings.update(made.id, { clientName: 'Autre', notes: 'x' }).ok, true);
  assert.equal(fx.bookings.rawById(made.id).clientName, null);
  db.prepare("UPDATE resource_bookings SET clientName = 'Ancien', clientPhone = '0600000000' WHERE id = ?").run(made.id);
  const read = fx.bookings.findById(made.id);
  assert.deepEqual(['clientName', 'clientPhone'].filter((column) => column in read), [], 'the legacy columns never leave the model');
});

test('rule 3 — a client without a valid e-mail refuses the save of a session dated today or later', () => {
  for (const email of ['', 'pas-un-mail']) {
    const without = client({ firstName: 'Sans', lastName: `Mail${email.length}`, email });
    const out = fx.bookings.createBooking(draft({ clientId: without, date: fx.DAY }));
    assert.deepEqual([out.status, out.code, out.field], [400, 'CLIENT_EMAIL_REQUIRED', 'client.email'], email);
    assert.equal(out.error, 'Ajoutez l\'e-mail du client : il est obligatoire pour une séance hors séjour.');
  }
});

test('rule 3 — the day of the session decides: today is refused, a day before today is saved without e-mail (Arbitrage A)', () => {
  const without = client({ firstName: 'Sans', lastName: 'Courrier', email: '' });
  const today = fx.bookings.createBooking(draft({ clientId: without, date: '2026-11-15' })); // date-literal-ok: the suite runs on its own clock (NOW), never the real today
  assert.equal(today.code, 'CLIENT_EMAIL_REQUIRED');
  const past = fx.bookings.createBooking(draft({ clientId: without, date: '2026-11-14' })); // date-literal-ok: the day before the suite's own today
  assert.equal(past.ok, true, JSON.stringify(past));
  assert.equal(fx.bookings.update(past.id, { notes: 'Corrigée' }).ok, true, 'an old visit can still be corrected');
});

test('rule 3 — an update that moves the booking to a client without e-mail is refused too, the stored booking untouched', () => {
  const made = fx.bookings.createBooking(draft());
  assert.equal(made.ok, true);
  const without = client({ firstName: 'Autre', lastName: 'Sansmail', email: '' });
  const out = fx.bookings.update(made.id, { clientId: without });
  assert.equal(out.code, 'CLIENT_EMAIL_REQUIRED');
  assert.notEqual(fx.bookings.rawById(made.id).clientId, without);
});

test('rule 3 (decided 2026-12-10) — only a creation, a client change and the fiche\'s own save demand the e-mail: an arrival or a planning move of a session whose client has none passes', () => {
  const id = client({ firstName: 'Perdu', lastName: 'Courrier', email: 'perdu.courrier@example.test' });
  const made = fx.bookings.createBooking(draft({ clientId: id }));
  assert.equal(made.ok, true, JSON.stringify(made));
  db.prepare("UPDATE clients SET email = '' WHERE id = ?").run(id);
  assert.equal(fx.bookings.update(made.id, { offeredMinutes: 30 }).ok, true, 'the arrival SAS offering time');
  assert.equal(fx.bookings.update(made.id, { notes: 'Déplacée', date: nextDay() }).ok, true, 'a planning move');
  const fiche = fx.bookings.update(made.id, { notes: 'Fiche', clientId: id }, { ficheSave: true });
  assert.equal(fiche.code, 'CLIENT_EMAIL_REQUIRED', 'the fiche\'s own save is refused');
  const sameClient = fx.bookings.update(made.id, { notes: 'Même client', clientId: id });
  assert.equal(sameClient.ok, true, 'the same client sent back is no change of client');
});

test('rule 4 — a session inside a stay keeps its stay\'s client: no client of its own is demanded', () => {
  const made = fx.bookings.createBooking(draft());
  db.pragma('foreign_keys = OFF');
  try {
    db.prepare('UPDATE resource_bookings SET reservationId = 77, clientId = NULL WHERE id = ?').run(made.id);
    assert.equal(fx.bookings.update(made.id, { notes: 'Dans un séjour' }).ok, true);
  } finally { db.pragma('foreign_keys = ON'); }
});

// ── the site, « Mon bain », vouchers ────────────────────────────────────────────────────────────────────────────────────

function bookOnline(customer, { date = nextDay(), channel = 'site' } = {}) {
  const quote = fx.offer.quote({
    resourceId: bath, date, start: '14:00', coveredBand: 'day', coveredMinutes: 60, coveredPeriod: null,
  });
  assert.equal(quote.ok, true, JSON.stringify(quote));
  return fx.offer.bookOutside({
    resourceId: bath,
    date,
    start: '14:00',
    end: quote.endTime,
    customer,
    fulfilments: [{ role: 'session', ...quote.session.line }],
    lines: [],
    tenders: [{ method: 'card', amountCents: quote.session.totalCents, source: 'payment-link:21' }],
    channel,
    now: fx.NOW,
  });
}

test('rules 11, 13 — a booking from the site makes the client from what was typed, and the sale belongs to him', () => {
  const answer = bookOnline({
    firstName: 'Marie', lastName: 'Dupond', email: 'marie.dupond@example.test', phone: '06 12 34 56 78', language: 'en',
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const booking = fx.bookings.rawById(answer.bookingId);
  const who = clientRow(booking.clientId);
  assert.deepEqual([who.firstName, who.lastName, who.email, who.phone, who.emailLanguage], ['Marie', 'Dupond', 'marie.dupond@example.test', '06 12 34 56 78', 'en']);
  assert.deepEqual([booking.clientName, booking.clientPhone], [null, null]);
  const sale = db.prepare('SELECT clientId, customerEmail FROM standalone_sales WHERE id = ?').get(answer.saleId);
  assert.deepEqual([sale.clientId, sale.customerEmail], [who.id, 'marie.dupond@example.test'], 'no longer on « Passage »');
  const [entry] = historyOf(who.id);
  assert.deepEqual([entry.eventType, entry.source], ['create', 'Réservation en ligne · Bain nordique · site']);
});

test('rule 11 — a single `name` is split on its first space; a single word is the first name (rule 23)', () => {
  const two = bookOnline({ name: 'Jean Pierre Martin', email: 'jean.martin@example.test' });
  assert.deepEqual([clientRow(fx.bookings.rawById(two.bookingId).clientId).firstName, clientRow(fx.bookings.rawById(two.bookingId).clientId).lastName], ['Jean', 'Pierre Martin']);
  const one = bookOnline({ name: 'Madonna', email: 'madonna@example.test' });
  assert.deepEqual([clientRow(fx.bookings.rawById(one.bookingId).clientId).firstName, clientRow(fx.bookings.rawById(one.bookingId).clientId).lastName], ['Madonna', '']);
});

test('rule 11 — an e-mail missing or invalid is refused before anything is written', () => {
  const before = [db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get().n, db.prepare('SELECT COUNT(*) AS n FROM clients').get().n];
  const missing = bookOnline({ name: 'Sans Mail' });
  assert.deepEqual([missing.ok, missing.code], [false, 'EMAIL_REQUIRED']);
  const invalid = bookOnline({ name: 'Mauvais Mail', email: 'pas-un-mail' });
  assert.deepEqual([invalid.ok, invalid.code], [false, 'EMAIL_INVALID']);
  assert.deepEqual([db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get().n, db.prepare('SELECT COUNT(*) AS n FROM clients').get().n], before);
});

test('rule 12 — the client of that e-mail (case-insensitive) is reused and completed: only its empty phone is filled', () => {
  const id = client({ firstName: 'Léa', lastName: 'Garcia', email: 'lea.garcia@example.test' });
  const answer = bookOnline({
    firstName: 'Léa', lastName: 'Garcia', email: 'LEA.Garcia@Example.test', phone: '0611111111', language: 'en',
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(fx.bookings.rawById(answer.bookingId).clientId, id, 'no second client');
  const after = clientRow(id);
  assert.deepEqual([after.phone, after.emailLanguage, after.email], ['0611111111', 'fr', 'lea.garcia@example.test'], 'the phone is filled, the language and the e-mail of the record are kept');
  const second = bookOnline({ firstName: 'Léa', lastName: 'Garcia', email: 'lea.garcia@example.test', phone: '0622222222' });
  assert.equal(clientRow(fx.bookings.rawById(second.bookingId).clientId).phone, '0611111111', 'a phone already there is never overwritten');
});

test('rule 11a — an address the strict check refuses (a comma) is EMAIL_INVALID before anything is written, the way findOrCreate would judge it', () => {
  const counts = () => JSON.stringify([db.prepare('SELECT COUNT(*) AS n FROM clients').get(), db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get(), db.prepare('SELECT COUNT(*) AS n FROM standalone_sales').get()]);
  const before = counts();
  const answer = bookOnline({ firstName: 'Virgule', lastName: 'Test', email: 'a,b@example.test' });
  assert.deepEqual([answer.ok, answer.code], [false, 'EMAIL_INVALID']);
  assert.equal(counts(), before);
});

test('rule 12 — another first / last name typed replaces the record\'s and the former one stays in his history (Arbitrage C)', () => {
  const id = client({ firstName: 'Paul', lastName: 'Bernard', email: 'paul.bernard@example.test' });
  const answer = bookOnline({ firstName: 'Pauline', lastName: 'Bernard', email: 'paul.bernard@example.test' }, { channel: 'mon-bain' });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual([clientRow(id).firstName, clientRow(id).lastName], ['Pauline', 'Bernard']);
  const online = historyOf(id).filter((entry) => entry.eventType === 'online');
  assert.equal(online.length, 1);
  assert.equal(online[0].source, 'Réservation en ligne · Bain nordique · Mon bain');
  assert.deepEqual(online[0].changes, [{ field: 'name', label: 'Prénom / Nom', kind: 'changed', fromText: 'Paul Bernard', toText: 'Pauline Bernard' }]);
});

test('rule 12 — the same name in another case or without accents is no rename and leaves no history line', () => {
  const id = client({ firstName: 'Jérôme', lastName: 'Lefèvre', email: 'jerome.lefevre@example.test' });
  const before = historyOf(id).length;
  const answer = bookOnline({ firstName: 'JEROME', lastName: 'lefevre', email: 'jerome.lefevre@example.test' });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual([clientRow(id).firstName, clientRow(id).lastName], ['Jérôme', 'Lefèvre']);
  assert.equal(historyOf(id).length, before);
});

test('rule 12 — the rename and its history line are one transaction: a booking refused afterwards leaves neither', () => {
  const id = client({ firstName: 'Hugo', lastName: 'Petit', email: 'hugo.petit@example.test' });
  const before = historyOf(id).length;
  assert.throws(() => db.transaction(() => {
    assert.equal(bookOnline({ firstName: 'Victor', lastName: 'Petit', email: 'hugo.petit@example.test' }).ok, true);
    throw new Error('the caller rolls back');
  })(), /the caller rolls back/);
  assert.deepEqual([clientRow(id).firstName, historyOf(id).length], ['Hugo', before]);
});

// ── the migration (rule 14, 14b) ────────────────────────────────────────────────────────────────────────────────────────

let legacySlot = 0;
function legacy({ name = null, phone = null, email = null, billing = null, invoiced = false, onClient = null } = {}) {
  legacySlot += 1;
  const passage = db.prepare('SELECT id FROM clients WHERE COALESCE(isPassage, 0) = 1 ORDER BY id LIMIT 1').get();
  let saleRef = null;
  if (email !== null || invoiced || onClient) {
    const sale = db.prepare("INSERT INTO standalone_sales (soldAt, clientId, customerName, customerEmail, status, invoiceNumber) VALUES ('2026-10-01T10:00:00Z', ?, ?, ?, 'paid', ?)") // date-literal-ok: a stored sale date nothing compares with today
      .run(onClient || (passage ? passage.id : null), name, email, invoiced ? 'F-2026-0001' : null).lastInsertRowid;
    saleRef = `standalone:${sale}`;
  }
  const id = db.prepare(`INSERT INTO resource_bookings (resourceId, clientName, clientPhone, date, startTime, endTime, saleRef, billingStreet, billingPostcode, billingCity)
    VALUES (?, ?, ?, ?, '09:00', '10:00', ?, ?, ?, ?)`).run(bath, name, phone, day(100 + legacySlot), saleRef, ...(billing || [null, null, null])).lastInsertRowid;
  return { id: Number(id), saleRef, saleId: saleRef ? Number(saleRef.split(':')[1]) : null };
}
const bookingOf = (id) => db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id);
const saleOf = (id) => db.prepare('SELECT * FROM standalone_sales WHERE id = ?').get(id);

test('rule 14 — a visitor with the e-mail of his sale reuses the one client of that e-mail', () => {
  const known = client({ firstName: 'Claire', lastName: 'Roux', email: 'claire.roux@example.test' });
  const visit = legacy({ name: 'Claire R.', email: 'Claire.Roux@example.test' });
  visitorsToClients(db);
  assert.equal(bookingOf(visit.id).clientId, known);
});

test('rule 14 — the real client of the sale comes first, even when two clients share its e-mail: no third record', () => {
  const own = client({ firstName: 'Marc', lastName: 'Duo', email: 'marc.duo@example.test' });
  client({ firstName: 'Marc', lastName: 'Duo bis', email: 'marc.duo@example.test' });
  const before = db.prepare('SELECT COUNT(*) AS n FROM clients').get().n;
  const visit = legacy({ name: 'Marc D.', email: 'marc.duo@example.test', onClient: own });
  visitorsToClients(db);
  assert.equal(bookingOf(visit.id).clientId, own);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, before);
});

test('rule 14 — otherwise a client is created: name split, phone, e-mail; its sale leaves « Passage » and says why; the history says « migration »', () => {
  const visit = legacy({ name: 'Nicolas Vidal', phone: '0699999999', email: 'nicolas.vidal@example.test', billing: ['3 rue des Lilas', '07000', 'Privas'] });
  visitorsToClients(db);
  const who = clientRow(bookingOf(visit.id).clientId);
  assert.deepEqual([who.firstName, who.lastName, who.email, who.phone, who.street, who.postalCode, who.city], ['Nicolas', 'Vidal', 'nicolas.vidal@example.test', '0699999999', '3 Rue des lilas', '07000', 'Privas']);
  assert.equal(saleOf(visit.saleId).clientId, who.id);
  assert.deepEqual(db.prepare('SELECT text FROM standalone_sale_history WHERE saleId = ?').all(visit.saleId).map((row) => row.text), ['Fiche client créée à partir de la séance (ancien client sans fiche)']);
  const [entry] = historyOf(who.id);
  assert.deepEqual([entry.eventType, entry.source], ['migration', 'Migration des séances sans fiche']);
});

test('rule 14 — an empty name gives the last name « Client séance n° <id> »', () => {
  const visit = legacy({ name: null, phone: null });
  visitorsToClients(db);
  assert.match(clientRow(bookingOf(visit.id).clientId).lastName, new RegExp(`^Client séance n° ${visit.id}$`, 'i'));
});

test('rule 14 — an issued invoice is never touched: its sale stays on « Passage »', () => {
  const visit = legacy({ name: 'Eva Blanc', email: 'eva.blanc@example.test', invoiced: true });
  const before = saleOf(visit.saleId).clientId;
  visitorsToClients(db);
  assert.equal(saleOf(visit.saleId).clientId, before);
  assert.ok(bookingOf(visit.id).clientId, 'the booking has its client all the same');
});

test('rule 14 — two visitors with the same e-mail end on one client; two with the same name and no e-mail on two (homonyms)', () => {
  const a = legacy({ name: 'Théo Marchand', email: 'theo.marchand@example.test' });
  const b = legacy({ name: 'T. Marchand', email: 'theo.marchand@example.test' });
  const c = legacy({ name: 'Sam Homonyme', phone: '0600000001' });
  const d = legacy({ name: 'Sam Homonyme', phone: '0600000002' });
  visitorsToClients(db);
  assert.equal(bookingOf(a.id).clientId, bookingOf(b.id).clientId);
  assert.notEqual(bookingOf(c.id).clientId, bookingOf(d.id).clientId);
});

test('rule 14 — a second run changes nothing', () => {
  legacy({ name: 'Idem Potent', email: 'idem.potent@example.test' });
  visitorsToClients(db);
  const snapshot = JSON.stringify([db.prepare('SELECT COUNT(*) AS n FROM clients').get(), db.prepare('SELECT COUNT(*) AS n FROM client_history').get(), db.prepare('SELECT COUNT(*) AS n FROM standalone_sale_history').get()]);
  visitorsToClients(db);
  assert.equal(JSON.stringify([db.prepare('SELECT COUNT(*) AS n FROM clients').get(), db.prepare('SELECT COUNT(*) AS n FROM client_history').get(), db.prepare('SELECT COUNT(*) AS n FROM standalone_sale_history').get()]), snapshot);
});

test('rule 14b — with no e-mail, the phone (+33 read as 0) AND the last name link the one existing client; a name alone never does', () => {
  const known = client({ firstName: 'Lucie', lastName: 'Fontaine', email: 'lucie.fontaine@example.test', phone: '06 12 34 56 78' });
  const same = legacy({ name: 'Lucie Fontaine', phone: '+33 6 12 34 56 78' });
  const nameOnly = legacy({ name: 'Lucie Fontaine', phone: null });
  const otherPhone = legacy({ name: 'Lucie Fontaine', phone: '0700000000' });
  visitorsToClients(db);
  assert.equal(bookingOf(same.id).clientId, known);
  assert.notEqual(bookingOf(nameOnly.id).clientId, known, 'a name alone never links');
  assert.notEqual(bookingOf(otherPhone.id).clientId, known, 'the phone of another person does not either');
});

test('rule 14b — two clients with that phone and last name: no guess, a client is created', () => {
  const first = client({ firstName: 'Ana', lastName: 'Jumeau', email: 'ana.jumeau@example.test', phone: '0655555555' });
  const second = client({ firstName: 'Ben', lastName: 'Jumeau', email: 'ben.jumeau@example.test', phone: '0655555555' });
  const visit = legacy({ name: 'Cléo Jumeau', phone: '0655555555' });
  visitorsToClients(db);
  assert.ok(![first, second].includes(bookingOf(visit.id).clientId));
});

// ── rule 20 : one path downstream ──────────────────────────────────────────────────────────────────────────────────────

test('rule 20 — the visit\'s document belongs to the booking\'s client record, whatever e-mail a caller types at the SAS', () => {
  const made = fx.bookings.createBooking(draft());
  const row = fx.bookings.rawById(made.id);
  const saleId = fx.visits.ensureDocument(row, {
    actor: 'user:1', stop: (refusal) => { throw new Error(JSON.stringify(refusal)); }, draft: { customer: { email: 'autre@example.test', registerAsClient: true } },
  });
  const sale = db.prepare('SELECT clientId, customerEmail FROM standalone_sales WHERE id = ?').get(saleId);
  assert.equal(sale.clientId, row.clientId);
  assert.notEqual(sale.customerEmail, 'autre@example.test');
  assert.equal(typeof fx.bookings.recordArrivalBilling, 'undefined', 'no typed billing address any more');
});
