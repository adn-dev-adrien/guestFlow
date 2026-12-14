/**
 * The English GuestFlow ships with, applied to the translation catalogue (specs/site/translation-catalogue.md §5). The migration that
 * moved `options.titleEn` and `resources.nameEn` into the catalogue is pruned (specs/tech/migrations-baseline.md); this stays.
 */

const { DEFAULT_TRANSLATIONS } = require('../utils/defaultTranslations');

/**
 * Fill the English GuestFlow ships with, wherever nothing is there yet.
 *
 * Runs on every boot: `ensureDefaultTimedOptionsForProperty` creates the check-in
 * and check-out options the day a property is added, and those need
 * their English too. Never overwrites — an operator's translation always wins.
 */
function applyDefaultTranslations(model) {
  const entries = model.listEntries();
  let filled = 0;
  for (const def of DEFAULT_TRANSLATIONS) {
    for (const entry of entries) {
      if (entry.kind !== def.kind || entry.sourceText !== def.fr) continue;
      if (entry.values && entry.values.en && String(entry.values.en.text).trim()) continue;
      if (model.seedValue({ entryKey: entry.entryKey, lang: 'en', text: def.en, sourceAtTime: entry.sourceText })) filled += 1;
    }
  }
  return filled;
}

module.exports = { applyDefaultTranslations };
