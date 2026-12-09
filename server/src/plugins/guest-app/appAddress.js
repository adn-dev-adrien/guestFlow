/**
 * The one sentence naming where the guest app's address is entered (specs/guest-app/guest-app-demo-mode.md rule 1): the `guestHost`
 * setting is internal, so it is edited only in Studio › Réglages › Application, never in Paramètres › Intégrations.
 * `MISSING` answers a link or a QR that cannot be built elsewhere; `TO_FILL` is the short form for the Studio's own Application screen.
 */

const MISSING = 'Il manque l’adresse de l’app clients (Studio › Application).';
const TO_FILL = 'Adresse de l’app clients à renseigner.';

module.exports = { MISSING, TO_FILL };
