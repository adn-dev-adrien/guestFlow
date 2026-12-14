/**
 * Boot migration of the direct-stay payment policy (specs/payments/quote-full-or-installments.md rules 1-2, § 5): `app_settings.directDepositEnabled`
 * (the general « Acompte » switch) and `quoteInstallmentsEnabled`, both INTEGER NOT NULL DEFAULT 0.
 *
 * The general switch starts ON when a logement already asks an acompte (`properties.depositEnabled = 1`), OFF otherwise: nothing changes on the day
 * it is installed. Only the run that adds the column decides — later boots never move an operator's choice. Idempotent.
 */
function runDirectPaymentMigration(db) {
  const columns = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  let started = null;
  if (!columns.includes('directDepositEnabled')) {
    db.exec('ALTER TABLE app_settings ADD COLUMN directDepositEnabled INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE app_settings SET directDepositEnabled = CASE WHEN EXISTS (SELECT 1 FROM properties WHERE depositEnabled = 1) THEN 1 ELSE 0 END');
    started = Boolean(db.prepare('SELECT directDepositEnabled AS value FROM app_settings LIMIT 1').get()?.value);
  }
  if (!columns.includes('quoteInstallmentsEnabled')) {
    db.exec('ALTER TABLE app_settings ADD COLUMN quoteInstallmentsEnabled INTEGER NOT NULL DEFAULT 0');
  }
  return { generalDepositStartedOn: started };
}

module.exports = { runDirectPaymentMigration };
