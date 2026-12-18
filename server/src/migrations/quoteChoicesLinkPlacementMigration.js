/**
 * Boot migration of the quote's link placement (specs/devis/devis-send-by-email.md rule 6a): a stored `site_quote` body that still holds the
 * previous default choices block verbatim gets the new one, each link under the option it pays; the template is renamed « Devis » while it
 * still bears its shipped name. An edited body or name is left alone. Idempotent.
 */
const { QUOTE_CHOICES_PREVIOUS, QUOTE_CHOICES_FR, QUOTE_CHOICES_EN } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const PREVIOUS_NAME = 'Devis envoyé suite à une demande du site';

const swap = (text, from, to) => (typeof text === 'string' && text.includes(from) ? text.split(from).join(to) : text);

function runQuoteChoicesLinkPlacementMigration(db) {
  const t = db.prepare("SELECT id, name, body, bodyEn FROM email_templates WHERE stableKey = 'site_quote'").get();
  if (!t) return { updated: false };
  const next = {
    name: t.name === PREVIOUS_NAME ? 'Devis' : t.name,
    body: swap(t.body, QUOTE_CHOICES_PREVIOUS.fr, QUOTE_CHOICES_FR),
    bodyEn: swap(t.bodyEn, QUOTE_CHOICES_PREVIOUS.en, QUOTE_CHOICES_EN),
  };
  const updated = next.name !== t.name || next.body !== t.body || next.bodyEn !== t.bodyEn;
  if (updated) db.prepare('UPDATE email_templates SET name = ?, body = ?, bodyEn = ? WHERE id = ?').run(next.name, next.body, next.bodyEn, t.id);
  return { updated };
}

module.exports = { runQuoteChoicesLinkPlacementMigration };
