/**
 * The credits read from the bank account (specs/accounting/qonto-bank-reconciliation.md rule 6): only what the
 * matching needs, never the counterparty's IBAN. Upserted by the Qonto id, so a re-read is harmless.
 */

function createBankTransactionsModel(db) {
  const upsertStmt = db.prepare(`
    INSERT INTO bank_transactions (id, bankAccountId, amountCents, currency, settledAt, emittedAt, updatedAt,
      operationType, label, counterpartyName, reference, note, source, fetchedAt, qontoReference, qontoId)
    VALUES (@id, @bankAccountId, @amountCents, @currency, @settledAt, @emittedAt, @updatedAt,
      @operationType, @label, @counterpartyName, @reference, @note, @source, @fetchedAt, @qontoReference, @qontoId)
    ON CONFLICT(id) DO UPDATE SET
      bankAccountId = excluded.bankAccountId, amountCents = excluded.amountCents, currency = excluded.currency,
      settledAt = excluded.settledAt, emittedAt = excluded.emittedAt, updatedAt = excluded.updatedAt,
      operationType = excluded.operationType, label = excluded.label, counterpartyName = excluded.counterpartyName,
      reference = excluded.reference, note = excluded.note, source = excluded.source, fetchedAt = excluded.fetchedAt,
      qontoReference = COALESCE(excluded.qontoReference, bank_transactions.qontoReference),
      qontoId = COALESCE(excluded.qontoId, bank_transactions.qontoId)
  `);

  const clean = (v) => (v == null ? '' : String(v));

  return {
    upsertMany(rows, { bankAccountId, source = 'qonto', now = new Date() } = {}) {
      const fetchedAt = now.toISOString();
      db.transaction(() => {
        rows.forEach((t) => upsertStmt.run({
          id: String(t.id),
          bankAccountId: String(t.bankAccountId || bankAccountId || ''),
          amountCents: Math.round(Number(t.amountCents)),
          currency: clean(t.currency) || 'EUR',
          settledAt: t.settledAt || null,
          emittedAt: t.emittedAt || null,
          updatedAt: t.updatedAt || null,
          operationType: clean(t.operationType),
          label: clean(t.label),
          counterpartyName: clean(t.counterpartyName),
          reference: clean(t.reference),
          note: clean(t.note),
          source: t.source || source,
          fetchedAt,
          qontoReference: t.transactionId ? String(t.transactionId) : null,
          qontoId: t.qontoId ? String(t.qontoId) : null,
        }));
      })();
      return rows.length;
    },

    /** Credits of one account, newest first. */
    listForAccount(bankAccountId) {
      return db.prepare('SELECT * FROM bank_transactions WHERE bankAccountId = ? ORDER BY settledAt DESC, id').all(String(bankAccountId));
    },

    get(id) {
      return db.prepare('SELECT * FROM bank_transactions WHERE id = ?').get(String(id)) || null;
    },

    /** specs/accounting/qonto-online-payouts.md rule 17 — the row a readable id or a Qonto reference names, with the UUID kept for it (null when none yet). */
    qontoRowOf(id) {
      return db.prepare('SELECT id, bankAccountId, qontoReference, qontoId, settledAt FROM bank_transactions WHERE id = ? OR qontoReference = ? LIMIT 1').get(String(id), String(id)) || null;
    },

    qontoIdOf(id) {
      const found = this.qontoRowOf(id);
      return found ? found.qontoId || null : null;
    },

    setQontoId(id, qontoId) {
      return db.prepare('UPDATE bank_transactions SET qontoId = ? WHERE id = ? OR qontoReference = ?').run(String(qontoId), String(id), String(id)).changes;
    },

    latestSettledAt(bankAccountId) {
      const row = db.prepare('SELECT MAX(settledAt) AS at FROM bank_transactions WHERE bankAccountId = ?').get(String(bankAccountId));
      return row ? row.at : null;
    },

    /** Whether a credit of the account settled since `since` still lacks Qonto's UUID (read before the client kept it). */
    lacksQontoId(bankAccountId, since) {
      return Boolean(db.prepare("SELECT 1 FROM bank_transactions WHERE bankAccountId = ? AND qontoId IS NULL AND source = 'qonto' AND settledAt >= ? LIMIT 1")
        .get(String(bankAccountId), String(since)));
    },

    count() {
      return db.prepare('SELECT COUNT(*) AS n FROM bank_transactions').get().n;
    },
  };
}

module.exports = { createBankTransactionsModel };
