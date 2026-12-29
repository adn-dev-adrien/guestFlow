/**
 * Rule 36 — the notice link for the e-mails of a direct stay carrying the insurance line.
 */

const sdk = require('../sdk');
const { insuranceLineCents } = require('./funding');

const TOKENS = [{ name: 'cancellationInsuranceNoticeUrl', label: 'Notice assurance annulation' }];
const FLAGS = [{ name: 'hasCancellationInsuranceNotice', label: 'Si assurance annulation' }];

function emailContextProvider(db, settings) {
  return {
    tokens: TOKENS,
    flags: FLAGS,
    build(reservationId) {
      const row = db.prepare('SELECT platform FROM read_reservations WHERE id = ?').get(Number(reservationId));
      const insured = row && sdk.coreModule('platformNameFormat').isDirectChannel(row.platform) && insuranceLineCents(db, reservationId) !== null;
      const url = insured ? settings.config().documentsUrl : '';
      return { tokens: { cancellationInsuranceNoticeUrl: url }, flags: { hasCancellationInsuranceNotice: Boolean(url) } };
    },
  };
}

module.exports = { emailContextProvider };
