/**
 * One-shot migration (specs/payments/quote-full-or-installments.md rules 12-13): the shipped money templates gain the bank-transfer block, and the site
 * quote swaps its « Contactez-nous » line for the two choices. The template seed is insert-only, so an already-seeded row would never see the new copy.
 *
 * A row is rewritten ONLY while its body still reads exactly what the previous release shipped (`PRE_TRANSFER_BODIES`): a template the operator
 * edited keeps their words (they can add the block with the chips). French and English sides are judged apart. Idempotent: a rewritten row no
 * longer matches the old copy.
 */
const { DEFAULT_TEMPLATES, PRE_TRANSFER_BODIES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

function runTransferBlocksMigration(db) {
  let cols;
  try {
    cols = db.prepare('PRAGMA table_info(email_templates)').all().map((c) => c.name);
  } catch {
    return { action: 'skipped-schema', updated: [] };
  }
  if (!cols.includes('stableKey')) return { action: 'skipped-schema', updated: [] };
  const hasEn = cols.includes('bodyEn');
  const updated = [];
  for (const [stableKey, previous] of Object.entries(PRE_TRANSFER_BODIES)) {
    const def = DEFAULT_TEMPLATES.find((t) => t.stableKey === stableKey);
    if (!def) continue;
    const fr = db.prepare("UPDATE email_templates SET body = ?, updatedAt = datetime('now') WHERE stableKey = ? AND body = ?").run(def.body, stableKey, previous.fr);
    const en = hasEn
      ? db.prepare("UPDATE email_templates SET bodyEn = ?, updatedAt = datetime('now') WHERE stableKey = ? AND bodyEn = ?").run(def.bodyEn, stableKey, previous.en)
      : { changes: 0 };
    if (Number(fr.changes) + Number(en.changes) > 0) updated.push(stableKey);
  }
  return { action: updated.length ? 'updated' : 'unchanged', updated };
}

module.exports = { runTransferBlocksMigration };
