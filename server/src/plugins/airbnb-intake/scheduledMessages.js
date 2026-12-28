/**
 * The texts GuestFlow writes for Airbnb's own scheduled messages (specs/platforms/airbnb-scheduled-messages.md rules 5-10): per property,
 * the four messages of the stay sequence rendered from the operator's templates, with the Airbnb schedule to pick, what was left out,
 * the lines meant for an e-mail, and whether the text changed since the operator last copied it.
 *
 * deps: `properties()` → `[{ id, name }]` (those with an Airbnb listing); `render({ stableKey, propertyId, markers, extraTokens, extraFlags })`
 * → `{ ok, text, leftOut }`; `link` → `{ urlFor, hostSet? }` | null; `copies` → the table model.
 */

const crypto = require('crypto');

const CODE_MARKER = '[Code de confirmation]';

// Airbnb's shortcode names, as the operator picks them in « Ajoutez des informations ».
const MARKERS = Object.freeze({
  clientFirstName: '[Prénom du voyageur]',
  clientLastName: '[Nom du voyageur]',
  arrivalDateLabel: "[Date d'arrivée]",
  departureDateLabel: '[Date de départ]',
  checkInLabel: "[Heure d'arrivée]",
  checkOutLabel: '[Heure de départ]',
  guestCount: '[Nombre de voyageurs]',
  reservationNumber: CODE_MARKER,
});

const MESSAGES = Object.freeze([
  { key: 'confirmation', title: 'Confirmation', stableKey: 'reservation_confirmation', schedule: "5 minutes après la réservation d'un voyageur" },
  { key: 'j7', title: 'J-7', stableKey: 'arrival_reminder_7d', schedule: 'Heure personnalisée · Arrivée · 7 jours avant · 10:00' },
  { key: 'j2', title: 'J-2', stableKey: 'arrival_reminder_1d', schedule: 'Heure personnalisée · Arrivée · 2 jours avant · 10:00' },
  { key: 'j1', title: 'J+1', stableKey: 'guest_thanks_j1', schedule: 'Heure personnalisée · Départ · 1 jour après · 10:00' },
]);

const EMAIL_LINE = /\b(?:e-?)?mails?\b/i;
const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** One message of one property. */
function cardOf({ message, propertyId, render, link, hostSet, copies }) {
  const code = link ? link.urlFor(propertyId, CODE_MARKER) : '';
  const rendered = render({
    stableKey: message.stableKey,
    propertyId,
    markers: MARKERS,
    extraTokens: { stayAppUrl: code },
    // specs/emails/pre-arrival-app-entries.md rule 6 — a property with a bed plan asks for the beds in the J-7 and the confirmation, without a date.
    extraFlags: {
      hasStayApp: Boolean(code), isDirectStay: false, hasBedPlanGeneric: Boolean(code && link.hasBedPlan && link.hasBedPlan(propertyId)),
    },
  });
  const base = { key: message.key, title: message.title, schedule: message.schedule };
  if (!hostSet) return { ...base, state: 'noHost' };
  if (!rendered.ok) return { ...base, state: 'noTemplate' };
  const hash = hashOf(rendered.text);
  const copy = copies.find(propertyId, message.key);
  return {
    ...base,
    text: rendered.text,
    textHash: hash,
    leftOut: rendered.leftOut,
    emailLines: rendered.text.split('\n').filter((line) => EMAIL_LINE.test(line)),
    state: !copy ? 'never' : (copy.textHash === hash ? 'copied' : 'stale'),
    copiedAt: copy ? copy.copiedAt : null,
  };
}

function build({ properties, render, link, copies }) {
  const hostSet = !link || typeof link.hostSet !== 'function' || link.hostSet();
  return {
    properties: properties().map((property) => {
      const hasStayApp = Boolean(link && link.urlFor(property.id, CODE_MARKER));
      return {
        propertyId: property.id,
        name: property.name,
        hasStayApp,
        hostSet,
        messages: MESSAGES.map((message) => cardOf({ message, propertyId: property.id, render, link, hostSet, copies })),
      };
    }),
  };
}

/**
 * The messages whose text changed since the operator copied it (state `stale`), per property — what the home's « À traiter » counts
 * (specs/platforms/airbnb-scheduled-messages.md rule 13). A message never copied is not counted: it asks nothing until the operator starts.
 * → `{ count, properties: [{ propertyId, name, titles }] }`.
 */
function staleMessages(deps) {
  const properties = build(deps).properties
    .map((p) => ({ propertyId: p.propertyId, name: p.name, titles: p.messages.filter((m) => m.state === 'stale').map((m) => m.title) }))
    .filter((p) => p.titles.length);
  return { count: properties.reduce((sum, p) => sum + p.titles.length, 0), properties };
}

/**
 * « Copier » — `textHash` is the hash of the text the operator copied; it is stored only when it is still the text as it is now, so a
 * template changed after the page loaded never reads « Copié ». → `{ ok: true, copiedAt }` | `{ ok: false, status, reason? }`.
 */
function markCopied({ propertyId, key, textHash, properties, render, link, copies, now = () => new Date().toISOString() }) {
  const message = MESSAGES.find((m) => m.key === key);
  if (!message || !properties().some((p) => p.id === Number(propertyId))) return { ok: false, status: 404 };
  const hostSet = !link || typeof link.hostSet !== 'function' || link.hostSet();
  const card = cardOf({ message, propertyId: Number(propertyId), render, link, hostSet, copies });
  if (!card.text) return { ok: false, status: 409 };
  if (textHash !== card.textHash) return { ok: false, status: 409, reason: 'CHANGED' };
  const copiedAt = now();
  copies.save(Number(propertyId), key, card.textHash, copiedAt);
  return { ok: true, copiedAt };
}

function copiesTable(db) {
  return {
    find: (propertyId, message) => db.prepare('SELECT textHash, copiedAt FROM airbnb_message_copies WHERE propertyId = ? AND message = ?').get(propertyId, message),
    save: (propertyId, message, textHash, copiedAt) => db.prepare(`INSERT INTO airbnb_message_copies (propertyId, message, textHash, copiedAt) VALUES (?, ?, ?, ?)
      ON CONFLICT (propertyId, message) DO UPDATE SET textHash = excluded.textHash, copiedAt = excluded.copiedAt`).run(propertyId, message, textHash, copiedAt),
  };
}

const copyMigrations = [{
  name: 'airbnb_message_copies_v1',
  up: (db) => db.exec(`CREATE TABLE IF NOT EXISTS airbnb_message_copies (
    propertyId INTEGER NOT NULL, message TEXT NOT NULL, textHash TEXT NOT NULL, copiedAt TEXT NOT NULL, PRIMARY KEY (propertyId, message))`),
}];

module.exports = {
  build, staleMessages, markCopied, copiesTable, copyMigrations, MESSAGES, MARKERS,
};
