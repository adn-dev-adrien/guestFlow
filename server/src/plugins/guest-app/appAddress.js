/**
 * The one sentence naming where the guest app's address is entered (specs/guest-app/guest-app-demo-mode.md rule 33): the `guestHost` setting is typed in
 * Paramètres › Plugins › « Application clients » only; the Studio shows it read-only with a link there.
 * `MISSING` answers a link or a QR that cannot be built; `TO_FILL` is the form for the Studio's own Application screen.
 */

const MISSING = 'Il manque l’adresse de l’application (Paramètres › Plugins).';
const TO_FILL = 'Adresse de l’app clients à renseigner dans Paramètres › Plugins.';

module.exports = { MISSING, TO_FILL };
