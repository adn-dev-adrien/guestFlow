// specs/platforms/airbnb-mail-intake.md rule 38 — why a mail's sender was not recognised: recorded, stored, worded.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { senderIssue, intakesTable } = require('../plugins/sdk/mailIntake');
const { verifyDkim } = require('../plugins/sdk/mailAuthentication');

const check = (reason, extra = {}) => ({ reason, from: 'automated@airbnb.com', expected: ['airbnb.com'], signers: [], ...extra });
const OPTS = { senderAddress: 'automated@airbnb.com' };

test('verifyDkim reports the signing domains of the passes it read', () => {
  const o = { domains: 'airbnb.com', trustedAuthservId: 'mx.google.com' };
  assert.deepEqual(verifyDkim('Authentication-Results: mx.google.com; dkim=pass header.d=a.com; dkim=pass header.d=b.com; dkim=fail header.d=c.com\r\n', o).signers, ['a.com', 'b.com']);
  assert.deepEqual(verifyDkim('Authentication-Results: mx.google.com; dkim=fail header.d=c.com\r\n', o).signers, []);
});

test('each reason of the table is worded: title, text and dashboard line', () => {
  assert.deepEqual(senderIssue(check('dkim-domain-mismatch', { signers: ['automated.airbnb.com'], expected: ['airbnb.com', 'airbnb.fr'] }), OPTS), {
    title: 'Expéditeur non reconnu : signé par automated.airbnb.com',
    text: 'Le mail dit venir de automated@airbnb.com, mais il est signé par automated.airbnb.com et non par airbnb.com ou airbnb.fr.',
    line: 'signé par automated.airbnb.com au lieu de airbnb.com ou airbnb.fr',
  });
  for (const reason of ['no-dkim-result', 'no-authentication-results']) {
    assert.deepEqual(senderIssue(check(reason), OPTS), {
      title: 'Expéditeur non prouvé : mail sans signature',
      text: 'Le mail dit venir de automated@airbnb.com, mais il ne porte aucune signature : n’importe qui peut écrire cette adresse.',
      line: 'sans signature (adresse automated@airbnb.com non prouvée)',
    });
  }
  assert.deepEqual(senderIssue(check('dkim-not-pass'), OPTS), {
    title: 'Signature invalide',
    text: 'Le mail dit venir de automated@airbnb.com, mais sa signature ne correspond pas à son contenu : il a pu être modifié ou imité.',
    line: 'signature de airbnb.com invalide',
  });
  for (const reason of ['no-trusted-authserv-id', 'untrusted-authserv-id']) {
    assert.deepEqual(senderIssue(check(reason), OPTS), {
      title: 'Vérification impossible : serveur de réception inconnu',
      text: 'La boîte de réception n’est pas chez un fournisseur connu : GuestFlow ne sait pas quel en-tête croire pour vérifier automated@airbnb.com. Le réglage « Serveur de réception » du plugin est à remplir.',
      line: 'serveur de réception inconnu (réglage à remplir)',
    });
  }
  for (const reason of ['malformed-authentication-results', 'oversized-authentication-results', 'no-domain', 'something-else', null]) {
    assert.deepEqual(senderIssue(check(reason), OPTS), {
      title: 'Vérification impossible : en-tête illisible',
      text: 'L’en-tête qui dit qui a envoyé le mail est mal formé : impossible de prouver qu’il vient de automated@airbnb.com.',
      line: 'en-tête d’authentification illisible',
    });
  }
});

test('a row read before the column existed says the cause was not recorded', () => {
  assert.deepEqual(senderIssue(null, OPTS), {
    title: 'Expéditeur non vérifié',
    text: 'Ce mail a été relevé avant que GuestFlow n’enregistre la cause : rien ne prouve qu’il vient de automated@airbnb.com.',
    line: 'expéditeur non vérifié (cause non enregistrée)',
  });
});

test('an empty from falls back to the sender setting, and a reference adds the closing sentence', () => {
  const issue = senderIssue(check('dkim-not-pass', { from: '' }), { ...OPTS, reference: 'la réservation HMABC12345 sur Airbnb' });
  assert.match(issue.text, /^Le mail dit venir de automated@airbnb\.com, mais .* imité\. Rien n’est rempli : vérifier la réservation HMABC12345 sur Airbnb, puis appliquer\.$/);
});

const table = intakesTable({ table: 't_intakes', refColumn: 'ref' });
const row = (messageId, extra) => ({ messageId, receivedAt: '2026-12-20T10:00:00Z', status: 'pending', ...extra }); // date-literal-ok: a stored receipt stamp, never compared with today

test('an unauthenticated mail stores its check, a verified one stores NULL, and the row reads back parsed', () => {
  const db = new Database(':memory:');
  db.exec(table.sql);
  const model = table.buildModel(db);
  const bad = model.insert(row('<a>', { senderVerified: false, senderCheck: check('dkim-domain-mismatch', { signers: ['x.com'] }) }));
  const good = model.insert(row('<b>', { senderVerified: true, senderCheck: check('dkim-pass') }));
  assert.deepEqual(model.get(bad).senderCheck, check('dkim-domain-mismatch', { signers: ['x.com'] }));
  assert.equal(model.get(good).senderCheck, null);
  assert.equal(db.prepare('SELECT senderCheck FROM t_intakes WHERE id = ?').get(good).senderCheck, null);
});

test('the boot migration adds the column to an old table, and twice changes nothing', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t_intakes (id INTEGER PRIMARY KEY, messageId TEXT NOT NULL UNIQUE, receivedAt TEXT NOT NULL, ref TEXT, parsed TEXT, status TEXT NOT NULL, error TEXT, reservationId INTEGER, appliedAt TEXT, dismissedAt TEXT, senderVerified INTEGER NOT NULL DEFAULT 0, parserVersion TEXT)');
  db.prepare("INSERT INTO t_intakes (messageId, receivedAt, status) VALUES ('<old>', '2026-12-01T00:00:00Z', 'proposed')").run(); // date-literal-ok: a stored receipt stamp, never compared with today
  const up = table.migrations.find((m) => m.name === 'intakes_sender_check_v4').up;
  up(db);
  up(db);
  assert.equal(table.buildModel(db).get(1).senderCheck, null);
});

test('a pass stores why an unauthenticated mail was refused, and nothing for a verified one', async () => {
  const db = new Database(':memory:');
  db.exec(table.sql);
  const intakes = table.buildModel(db);
  const mails = [
    { messageId: '<bad>', receivedAt: '2026-12-20T10:00:00Z', authenticated: false, authReason: 'dkim-domain-mismatch', from: 'automated@airbnb.com', authSigners: ['automated.airbnb.com'], authExpected: ['airbnb.com'] }, // date-literal-ok: a stored receipt stamp, never compared with today
    { messageId: '<ok>', receivedAt: '2026-12-20T11:00:00Z', authenticated: true, authReason: 'dkim-pass', from: 'automated@airbnb.com', authSigners: ['airbnb.com'], authExpected: ['airbnb.com'] }, // date-literal-ok: a stored receipt stamp, never compared with today
  ];
  await require('../plugins/sdk/mailIntake').readPass({
    intakes,
    settings: { mailbox: () => ({ host: 'h', user: 'u', password: 'p' }), sender: () => 'automated@airbnb.com' },
    readMails: async (cfg, h) => { for (const m of mails) await h.onMail(m); },
    skipReason: () => null,
    classify: () => ({ booking: {}, ref: 'R' }),
    process: () => 'pending',
  });
  assert.deepEqual(db.prepare("SELECT senderCheck FROM t_intakes WHERE messageId = '<bad>'").get().senderCheck, JSON.stringify(check('dkim-domain-mismatch', { signers: ['automated.airbnb.com'] })));
  assert.equal(db.prepare("SELECT senderCheck FROM t_intakes WHERE messageId = '<ok>'").get().senderCheck, null);
});

test('a mismatch with no named signer reads as an unreadable header, never « signé par  »', () => {
  assert.equal(senderIssue(check('dkim-domain-mismatch', { signers: [] }), OPTS).title, 'Vérification impossible : en-tête illisible');
});
