// specs/emails/guest-email-texts-made-simple.md rule 43 (loop 2 round 4, emails-e2) — the templates that leave only on an operator's act: their send mode is
// locked (shown, never offered as « Envoi automatique »), and the boot migration puts a stored « auto » back to « manual ». No import here on purpose: database.js
// reads this list while it boots, and the guest-app plugin's key must not be written in database.js (guest-app gating §5).
const OPERATOR_ACT_TEMPLATE_KEYS = ['session_cancellation_notice', 'guest_app_link', 'outside_invoice'];

module.exports = { OPERATOR_ACT_TEMPLATE_KEYS };
