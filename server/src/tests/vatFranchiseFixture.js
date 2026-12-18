// Shared fixture of the franchise-threshold suites (specs/accounting/vat-optional-mode.md rules 35-44): the finance
// dashboard's fixture plus the VAT regime in force. Not a test file.

const financeFixture = require('./financeDashboardFixture');
const vatFranchiseModel = require('../domains/finance/models/vatFranchiseModel');

const TODAY = '2026-10-28';

/** A database whose regime in force is the given one (default: franchise en base, art. 293 B). */
function franchiseDb({ regime = 'not_subject', mention = 'art_293_b', threshold = null } = {}) {
  const fixture = financeFixture.freshDb();
  fixture.db.prepare('INSERT INTO vat_periods (regime, rate, legalMention, basis) VALUES (?, ?, ?, ?)')
    .run(regime, regime === 'subject' ? 10 : 0, regime === 'subject' ? null : mention, 'all');
  if (threshold != null) fixture.db.prepare('UPDATE app_settings SET vatFranchiseThreshold = ?, vatFranchiseThresholdSetAt = ? WHERE id = 1').run(threshold, '2026-03-12');
  return { ...fixture, model: vatFranchiseModel.buildModel(fixture.db) };
}

const addPeriod = (db, regime, rate, mention = null) => Number(db
  .prepare('INSERT INTO vat_periods (regime, rate, legalMention, basis) VALUES (?, ?, ?, ?)').run(regime, rate, mention, 'all').lastInsertRowid);

const addRefund = (db, reservationId, refundDate, totalTtc, method = 'transfer') => db
  .prepare('INSERT INTO reservation_refunds (reservationId, refundDate, method, totalTtc) VALUES (?, ?, ?, ?)')
  .run(reservationId, refundDate, method, totalTtc);

module.exports = { ...financeFixture, TODAY, franchiseDb, addPeriod, addRefund };
