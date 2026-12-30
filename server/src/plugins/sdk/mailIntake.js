/**
 * The shared base of the plugins that read booking mails from the operator's mailbox and fill a fiche
 * (specs/plugins/sdk-mail-intake-base.md): the intake table, one read pass, the wiring of `register()` and
 * the home line. A plugin keeps what is its own — parsing, matching, the fiche patch — and hands it in.
 */

const express = require('express');
const mailboxReader = require('./mailboxReader');

const MAX_MAILS_PER_PASS = 200;
const SINCE_DAYS = 30;
const TICK_MS = 15 * 60 * 1000;
const AWAIT_TICK_MS = 5 * 60 * 1000;
const IDENT = /^\w+$/;

function intakesTable({ table, refColumn, waitingStatuses = [] }) {
  for (const name of [table, refColumn, ...waitingStatuses]) if (!IDENT.test(name)) throw new Error(`intakesTable: bad identifier "${name}"`);
  const list = (...statuses) => statuses.map((s) => `'${s}'`).join(', ');

  const sql = `
  CREATE TABLE IF NOT EXISTS ${table} (
    id            INTEGER PRIMARY KEY,
    messageId     TEXT NOT NULL UNIQUE,
    receivedAt    TEXT NOT NULL,
    ${refColumn} TEXT,
    parsed        TEXT,
    status        TEXT NOT NULL,
    error         TEXT,
    reservationId INTEGER,
    appliedAt     TEXT,
    dismissedAt   TEXT,
    senderVerified INTEGER NOT NULL DEFAULT 0,
    senderCheck   TEXT,
    parserVersion TEXT,
    createdAt     TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_${table}_reservation ON ${table}(reservationId);
`;

  const hasColumn = (db, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

  // Tables created before the sender check have no `senderVerified` column. A mail already applied was applied
  // under the old rules and stays trusted; every row still open (pending, proposed) was never checked and is `0`,
  // so the next pass proposes it with the warning instead of applying it.
  function addSenderVerifiedColumn(db) {
    if (hasColumn(db, 'senderVerified')) return;
    db.exec(`ALTER TABLE ${table} ADD COLUMN senderVerified INTEGER NOT NULL DEFAULT 0`);
    db.exec(`UPDATE ${table} SET senderVerified = 1 WHERE appliedAt IS NOT NULL`);
  }

  // A parse failure is stamped with the plugin version that read it (`parserVersion`), so a later parser fix reads
  // the mail again (`has`). Rows from before the stamp have none and are read again once.
  function addParserVersionColumn(db) {
    if (!hasColumn(db, 'parserVersion')) db.exec(`ALTER TABLE ${table} ADD COLUMN parserVersion TEXT`);
  }

  // Why the sender was not recognised (specs/platforms/airbnb-mail-intake.md rule 38); rows read before it keep NULL.
  function addSenderCheckColumn(db) {
    if (!hasColumn(db, 'senderCheck')) db.exec(`ALTER TABLE ${table} ADD COLUMN senderCheck TEXT`);
  }

  const hydrate = (row) => (row ? {
    ...row, parsed: row.parsed ? JSON.parse(row.parsed) : null, senderVerified: Number(row.senderVerified) !== 0, senderCheck: row.senderCheck ? JSON.parse(row.senderCheck) : null,
  } : null);

  function buildModel(db) {
    return {
      refColumn,
      // With `parserVersion`: a mail whose parse failed under another version is forgotten, so it is read again —
      // unless the operator dismissed it, which stays final.
      has(messageId, parserVersion = null) {
        const row = db.prepare(`SELECT id, status, parsed, parserVersion, dismissedAt FROM ${table} WHERE messageId = ?`).get(messageId);
        if (!row) return false;
        if (parserVersion && !row.dismissedAt && row.parsed == null && ['error', 'ignored'].includes(row.status) && row.parserVersion !== parserVersion) {
          db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
          return false;
        }
        return true;
      },
      insert(row) {
        const { messageId, receivedAt, parsed = null, status, error = null, senderVerified = true, senderCheck = null, parserVersion = null } = row;
        const r = db.prepare(`INSERT INTO ${table} (messageId, receivedAt, ${refColumn}, parsed, status, error, senderVerified, senderCheck, parserVersion)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(messageId) DO NOTHING`).run(messageId, receivedAt, row[refColumn] ?? null, parsed ? JSON.stringify(parsed) : null, status, error, senderVerified ? 1 : 0, senderVerified || !senderCheck ? null : JSON.stringify(senderCheck), parserVersion);
        return r.changes ? Number(r.lastInsertRowid) : null;
      },
      get(id) {
        return hydrate(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id)));
      },
      // Rows still waiting for a reservation, or for nothing the operator must do.
      listOpen() {
        return db.prepare(`SELECT * FROM ${table} WHERE status = 'pending' ORDER BY receivedAt`).all().map(hydrate);
      },
      // A second mail with the same reference changes nothing once the first one was written (edge case): applied,
      // proposed, or waiting for the operator (`waitingStatuses`).
      refAlreadyHandled(ref, exceptId) {
        return Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE ${refColumn} = ? AND id != ?
        AND senderVerified = 1 AND status IN (${list('applied', 'proposed', ...waitingStatuses)})`).get(ref, Number(exceptId)));
      },
      setStatus(id, { status, error = null, reservationId = undefined, applied = false }) {
        db.prepare(`UPDATE ${table} SET status = ?, error = ?,
        reservationId = COALESCE(?, reservationId),
        appliedAt = CASE WHEN ? THEN datetime('now') ELSE appliedAt END
        WHERE id = ?`).run(status, error, reservationId === undefined ? null : reservationId, applied ? 1 : 0, Number(id));
      },
      dismiss(id) {
        db.prepare(`UPDATE ${table} SET dismissedAt = datetime('now') WHERE id = ?`).run(Number(id));
      },
      // The intake the fiche shows: the latest one tied to the reservation and not dismissed.
      latestForReservation(reservationId) {
        return hydrate(db.prepare(`SELECT * FROM ${table} WHERE reservationId = ? AND dismissedAt IS NULL
        ORDER BY senderVerified DESC, id DESC LIMIT 1`).get(Number(reservationId)));
      },
      // Dashboard: unreadable mails, fiches waiting for the operator, bookings still without a fiche after a day,
      // and mails from a sender that could not be verified.
      listAttention(nowIso) {
        return db.prepare(`SELECT * FROM ${table} WHERE dismissedAt IS NULL AND (status IN (${list('error', ...waitingStatuses)})
        OR (status = 'proposed' AND senderVerified = 0)
        OR (status = 'pending' AND datetime(receivedAt) <= datetime(?, '-1 day'))) ORDER BY receivedAt DESC`).all(nowIso).map(hydrate);
      },
      // A mail speaks of the reservation, whatever became of it; an `ignored` one never does.
      tiedTo(reservationId, { verifiedOnly = false } = {}) {
        return Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE reservationId = ? AND status != 'ignored' AND senderVerified >= ?`).get(Number(reservationId), verifiedOnly ? 1 : 0));
      },
      // Mails that were not intakes are remembered, not counted as read.
      count() {
        return db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE status != 'ignored'`).get().n;
      },
      // An ignored mail older than the reader's window can no longer come back: forgotten.
      purgeIgnored(beforeIso) {
        db.prepare(`DELETE FROM ${table} WHERE status = 'ignored' AND dismissedAt IS NULL AND datetime(receivedAt) < datetime(?)`).run(beforeIso);
      },
    };
  }

  return {
    name: table,
    sql,
    migrations: [
      { name: 'intakes_table_v1', up: (db) => db.exec(sql) },
      { name: 'intakes_sender_verified_v2', up: addSenderVerifiedColumn },
      { name: 'intakes_parser_version_v3', up: addParserVersionColumn },
      { name: 'intakes_sender_check_v4', up: addSenderCheckColumn },
    ],
    buildModel,
    addSenderVerifiedColumn,
    addParserVersionColumn,
    addSenderCheckColumn,
  };
}

/**
 * One pass: read the mailbox, store every new mail (an intake, or `ignored`), then `process` each open intake.
 * `classify(mail)` returns `{ booking, ref }`, `{ error }` (a booking mail that does not parse) or `{ ignored: reason }`.
 * No guard here: the single-flight lives in `mount`.
 */
async function readPass({ intakes, settings, readMails, parserVersion = null, now = () => new Date(), log = () => {}, skipReason, classify, process }) {
  const mailbox = settings.mailbox();
  if (!mailbox.host || !mailbox.user || !mailbox.password) return { skipped: 'Boîte mail non configurée' };
  const skipped = skipReason();
  if (skipped) return { skipped };
  intakes.purgeIgnored(new Date(now().getTime() - (SINCE_DAYS + 1) * 24 * 3600 * 1000).toISOString());
  let read = 0;
  let unread = 0;
  // Mails arrive one by one: known ones are never downloaded, the others are all remembered (an intake, or
  // `ignored`), and a pass reads at most MAX_MAILS_PER_PASS of them, newest first.
  const take = (mail) => {
    const senderVerified = mail.authenticated === true;
    const senderCheck = senderVerified ? null : { reason: mail.authReason || null, from: mail.from || '', expected: mail.authExpected || [], signers: mail.authSigners || [] };
    const row = { messageId: mail.messageId, receivedAt: mail.receivedAt, senderVerified, senderCheck };
    // A pass counts the rows it really wrote: a mail another pass stored first is not read twice.
    const add = (extra, counts = true) => { if (intakes.insert({ ...row, ...extra }) !== null && counts) read += 1; };
    const remember = (error) => add({ status: 'ignored', error, parserVersion }, false);
    if (mail.skipped) { remember('Mail trop volumineux'); return; }
    const c = classify(mail);
    if (c.ignored) { remember(c.ignored); return; }
    // A forged mail that does not parse is noise for the operator, but it is remembered (`ignored`, out of every
    // list) so the next pass does not read it again.
    if (c.error) { add({ status: senderVerified ? 'error' : 'ignored', error: c.error, parserVersion }); return; }
    add({ [intakes.refColumn]: c.ref, parsed: c.booking, status: 'pending' });
  };
  // One mail that makes the intake step throw never stops the pass. A database error (SQLITE_BUSY…) is transient:
  // nothing is stored, so the next pass reads the mail again. Any other error is remembered like a mail that does not
  // parse: `error` for a verified mail, which shows on the home and is read again after a parser fix, `ignored` otherwise.
  const isolate = (fn) => (mail) => {
    try {
      fn(mail);
    } catch (err) {
      if (String(err && err.code).startsWith('SQLITE_')) {
        log(`mail intake: ${mail.messageId} not stored (${err.code}), retried on the next pass`);
        return;
      }
      const verified = mail.authenticated === true;
      try {
        intakes.insert({ messageId: mail.messageId, receivedAt: mail.receivedAt, status: verified ? 'error' : 'ignored', error: `Erreur de lecture : ${err.message}`, senderVerified: verified, parserVersion });
      } catch (storeErr) {
        log(`mail intake: ${mail.messageId} not stored (${storeErr.message})`);
      }
    }
  };
  await readMails(
    { ...mailbox, sender: settings.sender(), ...(settings.authentication ? settings.authentication() : {}) },
    { seen: (messageId) => intakes.has(messageId, parserVersion), onMail: isolate(take), limit: MAX_MAILS_PER_PASS, onCap: ({ notRead }) => { unread = notRead; } },
  );
  const outcome = {};
  for (const intake of intakes.listOpen()) {
    // One intake that throws is recorded and left behind: it would stay `pending`, first in listOpen, and stop
    // every later pass before the intakes behind it.
    let status;
    try {
      status = process(intake);
    } catch (err) {
      intakes.setStatus(intake.id, { status: 'error', error: `Erreur inattendue : ${err.message}` });
      status = 'error';
    }
    outcome[status] = (outcome[status] || 0) + 1;
  }
  return { read, ...(unread ? { unread } : {}), ...outcome };
}

/**
 * Everything `register()` wires around the pass: migrations, the guarded `runPass` (the job tick and « Relever
 * maintenant » share one pass: a second caller joins it), the job, the routes, the home attention and the data line.
 * `isPlatform(platformText)` names the plugin's platform: the mailbox is then read only while an iCal stay of that
 * platform awaits its mail (specs/platforms/mail-intake-on-ical-arrival.md), or once `mappingKey` (the setting that ties
 * the properties to the platform) changed. Without it, the timer.
 */
function mount(ctx, { table, path, attention, bootDelayMs, dataLabel, createService, mailboxInfo, extraTables = [], isPlatform, mappingKey }) {
  ctx.migrations(table.migrations);

  let model = null;
  const intakes = () => { if (!model) model = table.buildModel(ctx.db); return model; };
  const mailboxConfig = () => {
    const core = ctx.core.settings.mailbox();
    return { host: mailboxReader.resolveImapHost(core.host, ctx.settings.get('imapHost')), port: Number(ctx.settings.get('imapPort') || 993), user: core.user, password: core.password };
  };
  const service = () => createService({ intakes: intakes(), mailboxConfig });

  // The home line shows the mails left unread only once two passes in a row hit the cap: a first read of a 30-day
  // backlog, or a re-read after a parser update, drains within a pass or two and is no flood.
  function noteUnread(unread) {
    const streak = unread ? (Number(ctx.settings.get('unreadStreak')) || 0) + 1 : 0;
    ctx.settings.set('unreadStreak', String(streak));
    ctx.settings.set('unreadMails', String(streak >= 2 ? unread : 0));
  }

  let running = null;
  function runPass() {
    if (!running) {
      running = (async () => {
        let result;
        try {
          result = await service().runPass();
        } catch (err) {
          noteUnread(0);
          ctx.settings.set('lastOutcome', `Boîte illisible : ${err.message}`);
          throw err;
        }
        ctx.settings.set('lastRunAt', new Date().toISOString());
        // A pass that read nothing says why (no mailbox, no gîte number), so the card never reports a reading that did not happen.
        ctx.settings.set('lastOutcome', result.skipped || '');
        noteUnread(result.skipped ? 0 : result.unread || 0);
        return result;
      })().finally(() => { running = null; });
    }
    return running;
  }

  ctx.staySpokenFor((reservationId) => intakes().tiedTo(reservationId));

  async function loggedPass() {
    try {
      const result = await runPass();
      if (result.read || result.applied || result.error) ctx.log.info(`mail intake: ${JSON.stringify(result)}`);
      return true;
    } catch (err) {
      ctx.settings.set('lastRunAt', new Date().toISOString());
      ctx.log.warn(`mail intake failed: ${err.message}`);
      return false;
    }
  }

  if (isPlatform) {
    // Rule 1 — computed from the fiches, never stored: it survives a restart.
    const awaited = () => ctx.db.prepare(`SELECT id, platform FROM read_reservations
      WHERE kind = 'reservation' AND sourceType = 'ical' AND cancelledAt IS NULL AND datetime(createdAt) > datetime('now', '-1 day')`)
      .all().some((stay) => isPlatform(stay.platform) && !intakes().tiedTo(stay.id, { verifiedOnly: true }));
    // Rule 2b — `null` until the first reading since the start: a new parser version or a property tied meanwhile is taken up.
    let readWith = null;
    const readIfAwaited = async () => {
      const mapping = String(ctx.settings.get(mappingKey) || '');
      if (mapping === readWith && !awaited()) return;
      if (await loggedPass()) readWith = mapping;
    };
    ctx.events.on('ical.imported', readIfAwaited);
    ctx.jobs.every({ name: 'mail-intake', intervalMs: AWAIT_TICK_MS, bootDelayMs, run: readIfAwaited });
  } else {
    // Every `pollEveryHours` (3 by default). The job ticks every 15 minutes and only reads the mailbox once the
    // period has elapsed, so a new frequency applies without a restart.
    ctx.jobs.every({
      name: 'mail-intake',
      intervalMs: TICK_MS,
      bootDelayMs,
      run: async () => {
        const last = Date.parse(ctx.settings.get('lastRunAt') || '') || 0;
        const period = Number(ctx.settings.get('pollEveryHours') || 3) * 3600 * 1000;
        if (Date.now() - last >= period) await loggedPass();
      },
    });
  }

  const router = express.Router();
  const listAttention = (req, res) => res.json({ items: service().attention(), unread: Number(ctx.settings.get('unreadMails')) || 0 });
  router.get('/', listAttention);
  router.post('/run', async (req, res) => {
    try { res.json(await runPass()); } catch (err) { res.status(502).json({ error: err.message }); }
  });
  router.post('/test-mailbox', async (req, res) => res.json(await mailboxReader.testConnection(mailboxConfig())));
  router.get('/mailbox', (req, res) => {
    const cfg = mailboxConfig();
    res.json({ host: cfg.host, defaultHost: mailboxReader.imapHostFor(ctx.core.settings.mailbox().host), port: cfg.port, user: cfg.user, hasPassword: Boolean(cfg.password), lastRunAt: ctx.settings.get('lastRunAt') || null, lastOutcome: ctx.settings.get('lastOutcome') || '', ...(mailboxInfo ? mailboxInfo() : {}) });
  });
  // The banner of the fiche, ready to render.
  router.get('/reservation/:reservationId', (req, res) => res.json({ intake: service().blockFor(Number(req.params.reservationId)) }));
  router.post('/:intakeId/apply', (req, res) => {
    const result = service().applyFromBanner(Number(req.params.intakeId), req.body || {});
    res.status(result.status === 'error' ? 400 : 200).json(result);
  });
  router.post('/:intakeId/dismiss', (req, res) => { service().dismiss(Number(req.params.intakeId)); res.json({ ok: true }); });
  ctx.mount(path, router);
  ctx.attention({ key: attention.key, rank: attention.rank, handler: listAttention, summarize: attention.summarize });

  ctx.data({
    tables: [table.name, ...extraTables],
    purge: () => { model = null; },
    describe: () => {
      const n = intakes().count();
      return n > 0 ? [{ label: dataLabel(n), count: n }] : [];
    },
  });

  return { intakes, mailboxConfig, service, runPass };
}

const joinOr = (list) => list.join(' ou ');

// Rule 38 — why a mail's sender was not recognised, worded for the operator: `{ title, text, line }`. `check` is the stored
// `senderCheck` (null on a row read before it existed). `reference` (« la réservation X sur Airbnb ») adds the closing
// sentence of the banner; `senderAddress` is the legacy and `from` fallback.
function senderIssue(check, { senderAddress = '', reference = '' } = {}) {
  const from = (check && check.from) || senderAddress;
  const expected = joinOr((check && check.expected) || []);
  const signer = ((check && check.signers) || [])[0] || '';
  const close = reference ? ` Rien n’est rempli : vérifier ${reference}, puis appliquer.` : '';
  const issue = (title, text, line) => ({ title, text: `${text}${close}`, line });
  if (!check) return issue('Expéditeur non vérifié', `Ce mail a été relevé avant que GuestFlow n’enregistre la cause : rien ne prouve qu’il vient de ${senderAddress}.`, 'expéditeur non vérifié (cause non enregistrée)');
  // A pass from an unnamed signer (no header.d nor header.i) has nothing to show: it reads as an unreadable header.
  switch (check.reason === 'dkim-domain-mismatch' && !signer ? 'unnamed-signer' : check.reason) {
    case 'dkim-domain-mismatch':
      return issue(`Expéditeur non reconnu : signé par ${signer}`, `Le mail dit venir de ${from}, mais il est signé par ${signer} et non par ${expected}.`, `signé par ${signer} au lieu de ${expected}`);
    case 'no-dkim-result':
    case 'no-authentication-results':
      return issue('Expéditeur non prouvé : mail sans signature', `Le mail dit venir de ${from}, mais il ne porte aucune signature : n’importe qui peut écrire cette adresse.`, `sans signature (adresse ${from} non prouvée)`);
    case 'dkim-not-pass':
      return issue('Signature invalide', `Le mail dit venir de ${from}, mais sa signature ne correspond pas à son contenu : il a pu être modifié ou imité.`, `signature de ${expected} invalide`);
    case 'no-trusted-authserv-id':
    case 'untrusted-authserv-id':
      return issue('Vérification impossible : serveur de réception inconnu', `La boîte de réception n’est pas chez un fournisseur connu : GuestFlow ne sait pas quel en-tête croire pour vérifier ${from}. Le réglage « Serveur de réception » du plugin est à remplir.`, 'serveur de réception inconnu (réglage à remplir)');
    default:
      return issue('Vérification impossible : en-tête illisible', `L’en-tête qui dit qui a envoyé le mail est mal formé : impossible de prouver qu’il vient de ${from}.`, 'en-tête d’authentification illisible');
  }
}

const plural = (n) => `${n} ${n > 1 ? 'mails' : 'mail'}`;

// The mails to check, as a subject of the home: a pass that hit the mail cap leaves `unread` mails behind, and the line says so.
function summarizeMails(platformLabel) {
  return (payload) => {
    const n = Array.isArray(payload && payload.items) ? payload.items.length : 0;
    const unread = Number(payload && payload.unread) || 0;
    if (!n && !unread) return null;
    if (!n) return { count: 1, title: `Mails ${platformLabel} non lus : ${unread} (afflux).`, detail: 'Plafond de lecture atteint', severity: 'todo' };
    return { count: n, title: `Mails ${platformLabel} à vérifier`, detail: unread ? `${plural(n)} · ${unread} non lus (afflux)` : plural(n), severity: 'todo' };
  };
}

module.exports = { intakesTable, readPass, mount, summarizeMails, senderIssue };
