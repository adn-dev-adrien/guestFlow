/**
 * Pure audit helpers for a client record (no DB access) — specs/resources/outside-booking-client-record.md rules 17-19.
 *
 * `diffClient(before, after)` builds the ready-to-print rows `{ field, label, kind, fromText, toText }` of the
 * client's history, in the shape the reservation's history already uses; `sourceLabel` is the origin line printed
 * under an entry, `titleOf` its title. The client only renders them.
 */

const FIELD_LABELS = {
  name: 'Prénom / Nom',
  email: 'E-mail',
  phone: 'Téléphone',
  address: 'Adresse',
  postalCode: 'Code postal',
  city: 'Ville',
  notes: 'Notes',
  emailLanguage: 'Langue des e-mails',
  postStayEmailsDisabled: 'E-mails après séjour',
};

const LANGUAGE_TEXT = { fr: 'Français', en: 'Anglais' };

const EVENT_TITLES = {
  create: 'Création',
  update: 'Modification',
  online: 'Réservation en ligne',
  migration: 'Fiche créée à partir de la séance',
  merge: 'Fusion de fiches',
};

const text = (value) => String(value === null || value === undefined ? '' : value).trim();

const fullName = (client) => [text(client && client.firstName), text(client && client.lastName)].filter(Boolean).join(' ');

// The stored value of a field as it reads in the history: « Français », « Désactivés »… An empty value is `null`.
function valueText(field, client) {
  if (!client) return null;
  if (field === 'name') return fullName(client) || null;
  if (field === 'address') return text(client.address) || null;
  if (field === 'emailLanguage') return client.emailLanguage ? (LANGUAGE_TEXT[client.emailLanguage] || text(client.emailLanguage)) : null;
  if (field === 'postStayEmailsDisabled') return Number(client.postStayEmailsDisabled) === 1 ? 'Désactivés' : null;
  return text(client[field]) || null;
}

// Lower-cased, accents stripped: « jérôme » and « Jerome » are the same name.
const folded = (value) => text(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');

/** True when two names read the same, ignoring case, accents and spacing. */
const sameName = (a, b) => folded(a) === folded(b);

/**
 * The rows between two states of a client. `before` null is a creation: every filled field is an `added` row.
 * A state that did not change a field leaves no row; no row at all means a write that changed nothing.
 */
function diffClient(before, after) {
  const rows = [];
  for (const field of Object.keys(FIELD_LABELS)) {
    const from = before ? valueText(field, before) : null;
    const to = valueText(field, after);
    if (from === to) continue;
    let kind = 'changed';
    if (from === null) kind = 'added';
    else if (to === null) kind = 'removed';
    rows.push({ field, label: FIELD_LABELS[field], kind, fromText: from, toText: to });
  }
  return rows;
}

/** The origin line of an entry — « À la main · <user> », « Réservation en ligne · <resource> · <channel> », or a ready-made label (`{ type: 'label', label }`: « Calendrier iCal », « Demande de réservation sur le site »…) */
function sourceLabel(source = {}) {
  if (source.type === 'online') return ['Réservation en ligne', text(source.resource), text(source.channel)].filter(Boolean).join(' · ');
  if (source.type === 'label') return text(source.label) || 'À la main';
  if (source.type === 'migration') return 'Migration des séances sans fiche';
  if (source.type === 'merge') return `Fusion avec la fiche n° ${Number(source.withId)}`;
  return ['À la main', text(source.actor)].filter(Boolean).join(' · ');
}

/** Who typed it, as the history prints it (« À la main · Prénom Nom »): the acting user of a request. */
function sourceOfRequest(req) {
  const user = (req && req.user) || {};
  return { type: 'manual', actor: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.email || '' };
}

const titleOf = (eventType) => EVENT_TITLES[eventType] || EVENT_TITLES.update;

module.exports = {
  FIELD_LABELS, diffClient, sourceLabel, sourceOfRequest, titleOf, sameName, fullName, valueText,
};
