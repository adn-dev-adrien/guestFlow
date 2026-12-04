/**
 * The gate key in the guest emails (specs/guest-app/gate-access-sowel-connector.md §3.5 rule 23): the stored
 * result the house reported — composing an email never reaches it, and waits for nothing. Empty when
 * there is no usable key; the template's paragraph is then skipped by its flag. A code alone can be
 * dictated; a link alone installs the key (a profile without a code).
 */

// The labels are the editor's buttons: the server is the only place they are declared.
const TOKENS = [
  { name: 'gateAccessCode', label: 'Code portail' },
  { name: 'gateAccessUrl', label: 'Lien portail' },
];
const FLAGS = [{ name: 'hasGateAccess', label: 'Si accès portail' }];

function gateEmailContext(invitation) {
  const code = invitation && invitation.code ? String(invitation.code) : '';
  const url = invitation && invitation.url ? String(invitation.url) : '';
  // `keyStartsAt` is no token: the guest app reads it (specs/guest-app/guest-app-feedback-4-14.md rule 9a) to say when the gate tile opens.
  return {
    tokens: { gateAccessCode: code, gateAccessUrl: url },
    flags: { hasGateAccess: Boolean(code || url) },
    keyStartsAt: invitation && invitation.startsAt ? String(invitation.startsAt) : null,
  };
}

module.exports = { TOKENS, FLAGS, gateEmailContext };
