/**
 * ONE-LINE ADDRESS — a multi-line address field (« Établissement » company address, a lodging's own address) said on a single line: the shape every mail line, map query and
 * calendar `LOCATION` needs (specs/emails/guest-email-texts-made-simple.md rule 58, specs/emails/session-confirmation-warm-and-calendar.md rule 9).
 *
 * `oneLineAddress(text)` → each line trimmed, its trailing `,` / `;` dropped (the operator already typed one), empty lines dropped, the rest joined with « , ».
 * « 1 chemin du Lac,⏎20000 Ajaccio⏎ » → « 1 chemin du Lac, 20000 Ajaccio ». Pure: no DB, no clock.
 */
function oneLineAddress(text) {
  return String(text == null ? '' : text)
    .split(/[\r\n]+/)
    .map((line) => line.trim().replace(/[,;\s]+$/, ''))
    .filter(Boolean)
    .join(', ');
}

module.exports = { oneLineAddress };
