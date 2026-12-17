/**
 * Email log model — sole DB access for `email_log`
 * (specs/emails/email-automation.md §4.1 + §5).
 *
 * Records every send attempt (sent / failed / acknowledged-skip) — the cron, the
 * manual-send button and the acknowledge endpoint all funnel through this model.
 *
 * API:
 *   insert({ templateId, reservationId, status, errorMessage?, renderedSubject,
 *            renderedBody, recipientEmail, occurrenceKey? }) → created row
 *   existsFor(templateId, reservationId, statuses[], occurrenceKey?) → boolean
 *   hasFailure(templateId, reservationId, errorMessage) → a `failed` row with that stored reason exists
 *     `occurrenceKey` tells apart the several sends of one template on one reservation (one per
 *     installment: `installment:<id>`, specs/payments/direct-installments.md rule 19); '' for every other email.
 *   listPending({ today, lookbackDays })
 *                               → « manual » candidates not yet acted on (joins reservation + client
 *                                 + property). « auto » templates leave on their own and are never
 *                                 proposed (specs/settings/settings-rationalization.md rule 17b), nor is the acompte
 *                                 reminder of a stay whose dates were taken (specs/payments/payment-link-lifecycle.md rule 65).
 *   history({ limit, offset, reservationId?, templateId?, status? }) → { rows, total }
 *   latestForMailKey(mailKey) → the newest row of one message of no stay, or null (specs/emails/outside-stay-email-log.md rule 4)
 *   sentCountForMailKey(mailKey) → how many rows of that message were sent (the calendar invitation's SEQUENCE)
 *   sentCountFor(templateId, reservationId) → how many `sent` rows of that template this stay has (the stay invitation's SEQUENCE, and « was a confirmation sent »)
 */

const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { EVENT_TRIGGERED_STABLE_KEYS } = require('../utils/defaultEmailTemplatesRegistry');
const { registerDirectChannelSql } = require('../../catalogue/utils/platformNameFormat');
const { installmentLabel } = require('../../pricing/utils/installmentPlan');

const INSTALLMENT_STABLE_KEY = 'installment_request';

// The request whose departure unlocks each anchor's reminder (rule 40bis).
const REQUEST_KEY_BY_ANCHOR = { depositDueDate: 'deposit_request', balanceDueDate: 'balance_request' };

// Which templates the review queue proposes (specs/emails/no-automatic-email-without-approval.md §3 rule 3):
// the `manual` ones — each `auto` template is sent by the 08:00 pass, since its own mode is the only
// switch (specs/settings/settings-rationalization.md rule 17b). Literal constant, never user input.
const SEND_MODE_MANUAL_ONLY = "t.sendMode = 'manual'";

// specs/emails/email-history-rolling-window.md §3 rules 1 and 9 — an email_log row is "current" (shown + kept)
// while today ≤ the later of the arrival and the day it was written, + this many days; past that it is
// hidden by history() AND purged. The later of the two keeps a J+1 or a season e-mail, written after
// the arrival, visible as long as any other (rule 9, 2026-10-27 spec review).
const STAY_RETENTION_DAYS = 3;
// specs/emails/outside-stay-email-log.md rule 15 — an e-mail of no stay is kept this many days after it was sent, then purged.
const OUTSIDE_STAY_RETENTION_DAYS = 30;
const OUTSIDE_COLUMNS = ['kind', 'label', 'mailKey', 'ownerPluginId', 'clientLabel', 'placeLabel', 'ficheUrl'];
const CURRENT_ROW_SQL = (log) => `date(max(r.startDate, COALESCE(date(${log}.sentAt), r.startDate)), '+' || ? || ' days') >= date(?)`;

function buildModel(database) {
  // The own channels, read at query time (specs/plugins/plugins-phase-p-productisation.md rule 19).
  registerDirectChannelSql(database);
  const HAS_SALE_REF = database.prepare('PRAGMA table_info(email_log)').all().some((c) => c.name === 'saleRef');
  const HAS_OUTSIDE = database.prepare('PRAGMA table_info(email_log)').all().some((c) => c.name === 'kind');
  const OUTSIDE_SQL = HAS_OUTSIDE ? `, ${OUTSIDE_COLUMNS.join(', ')}` : '';
  const SELECT_COLS = `id, templateId, reservationId, sentAt, status, channel, errorMessage, renderedSubject, renderedBody, recipientEmail, occurrenceKey${HAS_SALE_REF ? ', saleRef' : ''}${OUTSIDE_SQL}`;

  // Resolve "today" to a UTC ISO date (matches SQLite's date('now')); injectable for tests.
  const resolveToday = (today) => (today ? String(today) : localTodayIso());

  const insertStmt = database.prepare(`
    INSERT INTO email_log
      (templateId, reservationId, sentAt, status, channel, errorMessage, renderedSubject, renderedBody, recipientEmail, occurrenceKey${HAS_SALE_REF ? ', saleRef' : ''}${OUTSIDE_SQL})
    VALUES
      (@templateId, @reservationId, datetime('now'), @status, @channel, @errorMessage, @renderedSubject, @renderedBody, @recipientEmail, @occurrenceKey${HAS_SALE_REF ? ', @saleRef' : ''}${HAS_OUTSIDE ? `, ${OUTSIDE_COLUMNS.map((c) => `@${c}`).join(', ')}` : ''})
  `);

  // The cron + pending list both need to know "has this (template, reservation) pair already
  // produced a `sent` or `acknowledged-skip` row?". A small prepared `IN (?, ?)` family
  // would force per-call SQL string assembly; an array-bind helper keeps it readable.
  function existsFor(templateId, reservationId, statuses = [], occurrenceKey = '') {
    if (!Array.isArray(statuses) || statuses.length === 0) return false;
    const placeholders = statuses.map(() => '?').join(', ');
    const row = database.prepare(
      `SELECT 1 FROM email_log WHERE templateId = ? AND reservationId = ? AND occurrenceKey = ? AND status IN (${placeholders}) LIMIT 1`
    ).get(Number(templateId), Number(reservationId), String(occurrenceKey), ...statuses);
    return Boolean(row);
  }

  // A `failed` row of this template and stay with this stored reason (an occurrence of any key).
  function hasFailure(templateId, reservationId, errorMessage) {
    return Boolean(database.prepare(
      "SELECT 1 FROM email_log WHERE templateId = ? AND reservationId = ? AND status = 'failed' AND errorMessage = ? LIMIT 1"
    ).get(Number(templateId), Number(reservationId), String(errorMessage)));
  }

  // specs/emails/outside-stay-email-log.md rule 4 — the newest row of one message (its `mailKey`), to tell a repeated failure from a new one.
  function latestForMailKey(mailKey) {
    if (!HAS_OUTSIDE || !mailKey) return null;
    return database.prepare(`SELECT ${SELECT_COLS} FROM email_log WHERE mailKey = ? ORDER BY id DESC LIMIT 1`).get(String(mailKey)) || null;
  }

  // specs/emails/session-confirmation-warm-and-calendar.md rule 9 — how many times one message (its `mailKey`) already left: the calendar invitation's SEQUENCE.
  function sentCountForMailKey(mailKey) {
    if (!HAS_OUTSIDE || !mailKey) return 0;
    return Number(database.prepare("SELECT COUNT(*) AS n FROM email_log WHERE mailKey = ? AND status = 'sent'").get(String(mailKey)).n);
  }

  // specs/emails/stay-confirmation-calendar-invitation.md rules 5 and 8 — what GuestFlow itself sent counts; a failed row, or one marked sent by hand (`manual`, it left elsewhere, with no invitation), does not.
  function sentCountFor(templateId, reservationId) {
    return Number(database.prepare("SELECT COUNT(*) AS n FROM email_log WHERE templateId = ? AND reservationId = ? AND status = 'sent' AND channel = 'smtp'").get(Number(templateId), Number(reservationId)).n);
  }

  function insert(payload) {
    const params = {
      templateId:      payload.templateId == null ? null : Number(payload.templateId),
      reservationId:   payload.reservationId == null ? null : Number(payload.reservationId),
      status:          String(payload.status || ''),
      channel:         payload.channel === 'manual' ? 'manual' : 'smtp',
      errorMessage:    String(payload.errorMessage || ''),
      renderedSubject: String(payload.renderedSubject || ''),
      renderedBody:    String(payload.renderedBody || ''),
      recipientEmail:  String(payload.recipientEmail || ''),
      occurrenceKey:   String(payload.occurrenceKey || ''),
      ...(HAS_SALE_REF ? { saleRef: payload.saleRef == null ? null : String(payload.saleRef) } : {}),
      ...(HAS_OUTSIDE ? Object.fromEntries(OUTSIDE_COLUMNS.map((c) => [c, payload[c] == null ? null : String(payload[c])])) : {}),
    };
    const info = insertStmt.run(params);
    return database.prepare(`SELECT ${SELECT_COLS} FROM email_log WHERE id = ?`).get(info.lastInsertRowid);
  }

  // Pending manual emails — used by the dashboard widget AND the EmailPendingDialog
  // (§3 rule 8). Joins email_templates × reservations × clients × properties; filters
  // out devis, expired stays > 7 days in the past, already-sent and already-acknowledged
  // pairs. Returns the rows the dashboard renders verbatim.
  //
  // Past-arrival guard (specs/emails/email-automation.md §3 rule 8): a before-or-on-arrival reminder
  // (`dayOffset <= 0`, e.g. J-7 / J-2) is pointless once the guest has arrived, but the 7-day
  // lookback window would otherwise keep re-proposing it for up to a week after `startDate`
  // (a J-2's send date stays in the window until startDate + 5 days). So such pairs are dropped
  // as soon as `startDate` is in the past. Post-stay emails (`dayOffset > 0`) are meant to fire
  // after arrival and are kept regardless.
  // One UNION branch per payment anchor (specs/payments/payment-schedule-and-cancellation.md §3.7 rule 41).
  // The two are identical apart from the three column names, so they are generated rather than
  // copy-pasted — a divergence between the acompte and the solde branch would be a silent bug.
  // Column names are hard-coded call-site constants, never user input.
  // specs/payments/payment-schedule-and-cancellation.md §3.7 rules 40bis + 40ter. Two guards the `start` anchor
  // does not need:
  //   • own channels only — an Airbnb guest owes their solde to Airbnb, not to us. The auto pass has
  //     had this filter since PR #458; the queue never needed it while both reminders were `auto`, and
  //     would have inherited the bug the day they became `manual`.
  //   • the matching request must actually have left — a reminder renders the payment link its request
  //     minted, so queuing one for a guest who was never asked would send a link that does not exist.
  const paymentAnchorBranch = (anchor, amountColumn, paidColumn, sendModePredicate) => `
      SELECT
        t.id   AS templateId,
        t.name AS templateName,
        t.dayOffset AS dayOffset,
        r.id   AS reservationId,
        r.startDate AS startDate,
        date(r.${anchor}, t.dayOffset || ' days') AS sendDate,
        c.id AS clientId,
        TRIM(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) AS clientFullName,
        COALESCE(c.email, '') AS clientEmail,
        COALESCE(p.name, '')  AS propertyName,
        '' AS occurrenceKey,
        NULL AS installmentNumber
      FROM email_templates t
      JOIN read_reservations r
        ON COALESCE(r.kind, 'reservation') = 'reservation'
       AND r.${anchor} IS NOT NULL
       AND COALESCE(r.${amountColumn}, 0) > 0
       AND COALESCE(r.${paidColumn}, 0) != 1
       AND date(r.${anchor}, t.dayOffset || ' days') BETWEEN date(?, '-' || ? || ' days') AND date(?)
      LEFT JOIN read_clients    c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE t.enabled = 1
        AND ${sendModePredicate}
        AND COALESCE(t.anchor, 'start') = '${anchor}'
        AND COALESCE(t.stableKey, '') NOT IN (${EVENT_TRIGGERED_STABLE_KEYS.map(() => '?').join(', ')})
        AND is_direct_channel(r.platform) = 1
        AND EXISTS (
          SELECT 1 FROM email_log rl
            JOIN email_templates rt ON rt.id = rl.templateId
          WHERE rl.reservationId = r.id AND rt.stableKey = ? AND rl.status = 'sent'
        )
        AND NOT EXISTS (
          SELECT 1 FROM email_log l
          WHERE l.templateId = t.id AND l.reservationId = r.id
            AND l.status IN ('sent', 'acknowledged-skip')
        )`;

  // specs/payments/direct-installments.md rule 19 — one entry PER installment: on its due date, while it is unpaid
  // and no request has left, until the stay is over. The pair (template, reservation) alone cannot tell
  // them apart, hence the occurrence key. Own channels only (rule 1), like the payment anchors above.
  const installmentBranch = (sendModePredicate) => `
      SELECT
        t.id   AS templateId,
        t.name AS templateName,
        t.dayOffset AS dayOffset,
        r.id   AS reservationId,
        r.startDate AS startDate,
        i.dueDate AS sendDate,
        c.id AS clientId,
        TRIM(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) AS clientFullName,
        COALESCE(c.email, '') AS clientEmail,
        COALESCE(p.name, '')  AS propertyName,
        'installment:' || i.id AS occurrenceKey,
        i.number AS installmentNumber
      FROM email_templates t
      JOIN read_reservation_installments i
        ON i.paid = 0 AND i.requestedAt IS NULL AND i.dueDate <= date(?)
      JOIN read_reservations r
        ON r.id = i.reservationId
       AND COALESCE(r.kind, 'reservation') = 'reservation'
       AND NOT (r.installmentsTarget > 0 AND ROUND(r.installmentsPaidAmount * 100) >= ROUND(r.installmentsTarget * 100))
       AND date(r.endDate) >= date(?)
      LEFT JOIN read_clients    c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE t.enabled = 1
        AND ${sendModePredicate}
        AND t.stableKey = '${INSTALLMENT_STABLE_KEY}'
        AND is_direct_channel(r.platform) = 1
        AND NOT EXISTS (
          SELECT 1 FROM email_log l
          WHERE l.templateId = t.id AND l.reservationId = r.id AND l.occurrenceKey = 'installment:' || i.id
            AND l.status IN ('sent', 'acknowledged-skip')
        )`;

  function listPending({ today, lookbackDays = 7 }) {
    const sendModePredicate = SEND_MODE_MANUAL_ONLY;
    // Event-/action-triggered templates (confirmation on payment, deposit request on host action — see
    // utils/reservationEmailSender) are sent programmatically, never from this date-driven queue.
    const notEvent = EVENT_TRIGGERED_STABLE_KEYS.map(() => '?').join(', ');
    // Four scheduling anchors, UNION-ed so each stays readable:
    //   • 'start'          → reservations, sendDate = startDate + dayOffset (legacy; past-arrival guard);
    //   • 'validUntil'     → open, deposit-unpaid devis, sendDate = validUntil + dayOffset
    //                        (specs/payments/online-payments-qonto.md §3.8);
    //   • 'depositDueDate' → reservations whose acompte is still unpaid, sendDate = that deadline
    //                        + dayOffset (specs/payments/payment-schedule-and-cancellation.md §3.7 rule 41);
    //   • 'balanceDueDate' → reservations whose solde is still unpaid, same shape.
    // The two payment anchors only ever match a reservation that still owes the money: a paid échéance
    // drops out of the queue on its own, without relying on the email_log dedup.
    const rows = database.prepare(`
      SELECT
        t.id   AS templateId,
        t.name AS templateName,
        t.dayOffset AS dayOffset,
        r.id   AS reservationId,
        r.startDate AS startDate,
        date(r.startDate, t.dayOffset || ' days') AS sendDate,
        c.id AS clientId,
        TRIM(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) AS clientFullName,
        COALESCE(c.email, '') AS clientEmail,
        COALESCE(p.name, '')  AS propertyName,
        '' AS occurrenceKey,
        NULL AS installmentNumber
      FROM email_templates t
      JOIN read_reservations r
        ON COALESCE(r.kind, 'reservation') = 'reservation'
       AND date(r.startDate, t.dayOffset || ' days') BETWEEN date(?, '-' || ? || ' days') AND date(?)
       AND (t.dayOffset > 0 OR date(r.startDate) >= date(?))
      LEFT JOIN read_clients    c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE t.enabled = 1
        AND ${sendModePredicate}
        AND COALESCE(t.anchor, 'start') = 'start'
        AND COALESCE(t.stableKey, '') NOT IN (${notEvent})
        AND NOT EXISTS (
          SELECT 1 FROM email_log l
          WHERE l.templateId = t.id AND l.reservationId = r.id
            AND l.status IN ('sent', 'acknowledged-skip')
        )

      UNION ALL

      SELECT
        t.id   AS templateId,
        t.name AS templateName,
        t.dayOffset AS dayOffset,
        r.id   AS reservationId,
        r.startDate AS startDate,
        date(r.validUntil, t.dayOffset || ' days') AS sendDate,
        c.id AS clientId,
        TRIM(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) AS clientFullName,
        COALESCE(c.email, '') AS clientEmail,
        COALESCE(p.name, '')  AS propertyName,
        '' AS occurrenceKey,
        NULL AS installmentNumber
      FROM email_templates t
      JOIN read_reservations r
        ON COALESCE(r.kind, '') = 'devis'
       AND r.validUntil IS NOT NULL
       AND COALESCE(r.devisStatus, '') NOT IN ('converted', 'abandoned')
       AND COALESCE(r.convertedReservationId, 0) = 0
       AND COALESCE(r.depositPaid, 0) != 1
       AND date(r.validUntil, t.dayOffset || ' days') BETWEEN date(?, '-' || ? || ' days') AND date(?)
      LEFT JOIN read_clients    c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
      WHERE t.enabled = 1
        AND ${sendModePredicate}
        AND COALESCE(t.anchor, 'start') = 'validUntil'
        AND COALESCE(t.stableKey, '') NOT IN (${notEvent})
        AND NOT EXISTS (
          SELECT 1 FROM email_log l
          WHERE l.templateId = t.id AND l.reservationId = r.id
            AND l.status IN ('sent', 'acknowledged-skip')
        )

      UNION ALL

      ${paymentAnchorBranch('depositDueDate', 'depositAmount', 'depositPaid', sendModePredicate)}

      UNION ALL

      ${paymentAnchorBranch('balanceDueDate', 'balanceAmount', 'balancePaid', sendModePredicate)}

      UNION ALL

      ${installmentBranch(sendModePredicate)}

      ORDER BY startDate ASC, dayOffset ASC, installmentNumber ASC
    `).all(
      // 'start' branch (the extra `today` is its past-arrival guard), then 'validUntil'…
      String(today), Number(lookbackDays), String(today), String(today), ...EVENT_TRIGGERED_STABLE_KEYS,
      String(today), Number(lookbackDays), String(today), ...EVENT_TRIGGERED_STABLE_KEYS,
      // …then the two payment anchors, each followed by its channel list and its request key.
      String(today), Number(lookbackDays), String(today), ...EVENT_TRIGGERED_STABLE_KEYS,
      REQUEST_KEY_BY_ANCHOR.depositDueDate,
      String(today), Number(lookbackDays), String(today), ...EVENT_TRIGGERED_STABLE_KEYS,
      REQUEST_KEY_BY_ANCHOR.balanceDueDate,
      // …and the installment branch: its due-date cut-off, then the stay still running.
      String(today), String(today),
    );
    return withInstallmentNames(withoutRemindersOnTakenDates(rows));
  }

  // specs/payments/quote-full-or-installments.md rule 8 — the queue names the installment like the fiche: « Acompte », « Échéance n », « Solde ».
  function withInstallmentNames(rows) {
    if (!rows.some((row) => row.installmentNumber)) return rows;
    const read = database.prepare(`
      SELECT i.number, r.depositPaid, r.depositPaidCash, r.depositAmount,
             (SELECT COUNT(*) FROM read_reservation_installments a WHERE a.reservationId = i.reservationId) AS count
        FROM read_reservation_installments i JOIN read_reservations r ON r.id = i.reservationId
       WHERE i.id = ?`);
    return rows.map((row) => {
      const id = row.installmentNumber && String(row.occurrenceKey || '').startsWith('installment:') ? Number(row.occurrenceKey.slice(12)) : null;
      const found = id ? read.get(id) : null;
      return found ? { ...row, installmentName: installmentLabel(found.number, found.count, { stay: found }) } : row;
    });
  }

  // specs/payments/payment-link-lifecycle.md rule 65 — the acompte reminder of a stay whose nights another stay took is never
  // proposed: its send would be refused (rule 35), and the guest is told by the notice of rule 43 instead.
  function withoutRemindersOnTakenDates(rows) {
    const reminder = database.prepare("SELECT id FROM email_templates WHERE stableKey = 'deposit_reminder'").get();
    if (!reminder || !rows.some((row) => Number(row.templateId) === Number(reminder.id))) return rows;
    // A minimal schema (a unit suite's) without the stay kind or conversion holds no dates.
    const columns = new Set(database.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name));
    if (!['kind', 'platform', 'propertyId', 'convertedReservationId'].every((name) => columns.has(name))) return rows;
    const { takenByOf } = require('../../reservations/utils/datesTaken');
    return rows.filter((row) => Number(row.templateId) !== Number(reminder.id) || !takenByOf(database, row.reservationId));
  }

  // Rolling-window history (specs/emails/email-history-rolling-window.md §3 rule 2): the rows of a stay whose reservation exists AND is still
  // current (today ≤ startDate + retention) — the join also drops orphan rows (email_log has no FK cascade) — and, since
  // specs/emails/outside-stay-email-log.md rule 15, the rows of no stay for 30 days after they were sent. The retention + today are bound, never interpolated.
  function history({ limit = 50, offset = 0, reservationId, templateId, status, today } = {}) {
    const day = resolveToday(today);
    const outside = HAS_OUTSIDE
      ? `OR (l.reservationId IS NULL AND (l.kind IS NOT NULL${HAS_SALE_REF ? ' OR l.saleRef IS NOT NULL' : ''}) AND date(l.sentAt, '+' || ? || ' days') >= date(?))`
      : '';
    // Window predicate first → its params lead the positional list.
    const where = [`((r.id IS NOT NULL AND ${CURRENT_ROW_SQL('l')}) ${outside})`];
    const params = [STAY_RETENTION_DAYS, day, ...(HAS_OUTSIDE ? [OUTSIDE_STAY_RETENTION_DAYS, day] : [])];
    if (reservationId != null) { where.push('l.reservationId = ?'); params.push(Number(reservationId)); }
    if (templateId    != null) { where.push('l.templateId    = ?'); params.push(Number(templateId)); }
    if (status        != null) { where.push('l.status        = ?'); params.push(String(status)); }
    const whereClause = `WHERE ${where.join(' AND ')}`;
    const HAS_SALES = HAS_SALE_REF && Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'standalone_sales'").get());
    const saleJoin = HAS_SALES ? "LEFT JOIN standalone_sales s ON l.saleRef = 'standalone:' || s.id" : '';
    const outsideColumns = HAS_OUTSIDE
      ? `, l.kind, l.label, l.mailKey, l.ownerPluginId, l.clientLabel, l.placeLabel, l.ficheUrl${HAS_SALE_REF ? ', l.saleRef' : ''}${HAS_SALES ? ', s.customerName AS saleCustomerName, s.soldAt AS saleSoldAt' : ''}`
      : '';

    const total = database.prepare(`
      SELECT COUNT(*) AS n
      FROM email_log l
      LEFT JOIN read_reservations r ON r.id = l.reservationId
      ${whereClause}
    `).get(...params).n;

    const rows = database.prepare(`
      SELECT
        l.id, l.templateId, l.reservationId, l.sentAt, l.status, l.channel, l.errorMessage,
        l.renderedSubject, l.renderedBody, l.recipientEmail, l.occurrenceKey,
        COALESCE(t.name, '') AS templateName,
        TRIM(COALESCE(c.firstName, '') || ' ' || COALESCE(c.lastName, '')) AS clientFullName,
        COALESCE(p.name, '') AS propertyName,
        r.startDate AS reservationStartDate,
        r.endDate   AS reservationEndDate${outsideColumns}
      FROM email_log l
      LEFT JOIN read_reservations    r ON r.id = l.reservationId
      LEFT JOIN email_templates t ON t.id = l.templateId
      LEFT JOIN read_clients         c ON c.id = r.clientId
      LEFT JOIN read_properties      p ON p.id = r.propertyId
      ${saleJoin}
      ${whereClause}
      ORDER BY l.sentAt DESC, l.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, Number(limit), Number(offset));

    return { rows, total };
  }

  // Purge every email_log row that is no longer current (specs/emails/email-history-rolling-window.md §3 rule 3):
  // no reservation backs it within the retention window — covers both past-window rows and orphans (the
  // reservation was deleted). Idempotent; returns the number of rows removed. `today` injectable for tests.
  // A row of no stay is never purged as an orphan the day it was sent: it has its own, longer window (specs/emails/outside-stay-email-log.md rule 15).
  function purgeRealizedStays(today) {
    const day = resolveToday(today);
    const stays = database.prepare(`
      DELETE FROM email_log
      WHERE ${HAS_SALE_REF ? 'email_log.saleRef IS NULL AND ' : ''}${HAS_OUTSIDE ? 'email_log.kind IS NULL AND ' : ''}NOT EXISTS (
        SELECT 1 FROM read_reservations r
        WHERE r.id = email_log.reservationId
          AND ${CURRENT_ROW_SQL('email_log')}
      )
    `).run(STAY_RETENTION_DAYS, day).changes;
    // Rule 15 — a row of no stay (a sale's link, a session, a voucher) is kept 30 days after it was sent, whatever the date of its sale.
    const outside = HAS_OUTSIDE ? database.prepare(`
      DELETE FROM email_log
      WHERE reservationId IS NULL AND (kind IS NOT NULL${HAS_SALE_REF ? ' OR saleRef IS NOT NULL' : ''})
        AND date(sentAt, '+' || ? || ' days') < date(?)
    `).run(OUTSIDE_STAY_RETENTION_DAYS, day).changes : 0;
    return stays + outside;
  }

  function findById(id) {
    return database.prepare(`SELECT ${SELECT_COLS} FROM email_log WHERE id = ?`).get(Number(id));
  }

  // Most recent successful-send timestamp for a (template, reservation) pair, or null if it was
  // never sent. Drives the "déjà envoyé le …" guard when queuing a manual email
  // (specs/emails/manual-email-from-template.md §3 rule 5).
  function lastSentAt(templateId, reservationId, occurrenceKey = '') {
    const row = database.prepare(
      "SELECT MAX(sentAt) AS lastSentAt FROM email_log WHERE templateId = ? AND reservationId = ? AND occurrenceKey = ? AND status = 'sent'"
    ).get(Number(templateId), Number(reservationId), String(occurrenceKey));
    return row && row.lastSentAt ? row.lastSentAt : null;
  }

  return {
    insert,
    existsFor,
    hasFailure,
    listPending,
    history,
    latestForMailKey,
    sentCountForMailKey,
    sentCountFor,
    purgeRealizedStays,
    findById,
    lastSentAt,
  };
}

buildModel.STAY_RETENTION_DAYS = STAY_RETENTION_DAYS;
buildModel.OUTSIDE_STAY_RETENTION_DAYS = OUTSIDE_STAY_RETENTION_DAYS;

const defaultModel = (() => {
  try {
    return buildModel(require('../../../database'));
  } catch {
    return null;
  }
})();

if (defaultModel) {
  defaultModel.buildModel = buildModel;
  module.exports = defaultModel;
} else {
  module.exports = { buildModel };
}
