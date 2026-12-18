const sdk = require('../../sdk');
const { refusal } = require('../refusals');

const termsModel = sdk.coreModule('termsModel');
const { requireAccepted } = sdk.coreModule('termsAcceptance');

/**
 * The acceptance of what a cart owes (orders rule 38, arrival-time rules): a refusal (`TERMS_NOT_ACCEPTED`, `TERMS_OUTDATED`) or null,
 * and the acceptance recorded on the stay with the channel `guest-app`. A demo stay is judged like a real one and written nowhere.
 */
function acceptTerms({ acceptedTerms, ip, userAgent }, stay, terms, at) {
  const sent = Array.isArray(acceptedTerms) ? acceptedTerms : [];
  for (const owed of terms.required) {
    const given = sent.find((t) => t.activity === owed.activity);
    const code = requireAccepted({
      activity: owed.activity, versionId: given ? given.versionId : null, subjectType: 'reservation', subjectRef: stay.id,
    });
    if (code === 'TERMS_NOT_ACCEPTED') return refusal(422, code, 'termsNotAccepted');
    if (code) return refusal(409, code, 'termsOutdated');
    if (stay.demo) continue;
    termsModel.insertAcceptance({
      activity: owed.activity,
      subjectType: 'reservation',
      reservationId: stay.id,
      termsVersionId: owed.versionId,
      version: owed.version,
      acceptedAt: at.toISOString(),
      ip: ip || null,
      userAgent: String(userAgent || '').slice(0, 300) || null,
      channel: 'guest-app',
      historyLabel: `Conditions générales — ${owed.label}`,
    });
  }
  return null;
}

module.exports = { acceptTerms };
