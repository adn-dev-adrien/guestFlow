/**
 * « Commune à tout le séjour » (specs/reservations/composed-stay-shared-options.md rules 1-2): the catalogue flag that makes an article one line for the whole
 * stay on a composed fiche. Pure helpers over a better-sqlite3 handle, no module state.
 *
 *   seedStayWideOptions(db)        the one-shot seed: drinks, activities, food, early arrival, late departure, the cancellation insurance → the number of rows ticked
 *   stayWideCategoriesOf(options)  the categories that already hold a stay-wide option (the form's default for a new option)
 */
const { normalizeCategory } = require('../../catalogue/utils/optionGrouping');
const stayWideOptionsModel = require('../models/stayWideOptionsModel');
const stayWideOptionsWritesModel = require('../../catalogue/models/stayWideOptionsWritesModel');

const SEEDED_CATEGORIES = ['boissons', 'animations', 'restauration'];
const SEEDED_TYPES = ['early_check_in', 'late_check_out'];

// Case and accents ignored: « Boissons », « boissons », « Animations » all match.
const fold = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

function seedStayWideOptions(db) {
  const rows = stayWideOptionsModel.listOptionsByStayWide(db);
  const wanted = rows.filter((row) => SEEDED_CATEGORIES.includes(fold(row.category))
    || SEEDED_TYPES.includes(row.autoOptionType)
    || Number(row.isCancellationInsurance || 0) === 1);
  const tick = stayWideOptionsWritesModel.prepareUpdateOptionsStayWide(db);
  wanted.forEach((row) => tick.run(row.id));
  return wanted.length;
}

function stayWideCategoriesOf(options) {
  const seen = new Set();
  (options || []).forEach((option) => {
    const category = normalizeCategory(option.category);
    if (category && Number(option.stayWide || 0) === 1) seen.add(category);
  });
  return [...seen].sort((a, b) => a.localeCompare(b, 'fr'));
}

module.exports = { seedStayWideOptions, stayWideCategoriesOf };
