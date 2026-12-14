/**
 * Catalogue writes that plugins ask of the core (specs/tech/architecture-boundaries.md rules 5 and 7): `options`, `properties` and
 * `pricing_rules` columns a plugin owns the meaning of, bound to the caller's handle (its transaction included).
 * Reached through `sdk.core.catalogue` (`plugins/sdk/coreServices.js`).
 */

function create(database) {
  return {
    /** A catalogue option the plugin owns, found later by its `autoOptionType` tag. → the new option id. */
    insertTaggedOption({ title, priceType, autoOptionType }) {
      const created = database.prepare('INSERT INTO options (title, priceType, price, autoOptionType) VALUES (?, ?, 0, ?)').run(title, priceType, autoOptionType);
      return Number(created.lastInsertRowid);
    },

    /** Tariff recipes' erasure: the properties lose their recipe (and the cleaning fees it owns), the seasons their recipe key. */
    resetTariffRecipeLinks() {
      database.prepare("UPDATE properties SET tariffRecipeId = '', tariffRecipeVersion = ''").run();
      database.prepare("UPDATE properties SET platformCleaningFees = '[]'").run();
      database.prepare('UPDATE pricing_rules SET seasonKey = NULL').run();
    },

    /** The recipe-owned extra-guest fields of a property: only those given are written. */
    setExtraGuestConfig(propertyId, { unit, includedGuests }) {
      if (unit !== undefined) {
        database.prepare("UPDATE properties SET extraGuestPriceUnit = ?, updatedAt = datetime('now') WHERE id = ?")
          .run(unit === 'per_night' ? 'per_night' : 'per_stay', propertyId);
      }
      if (includedGuests !== undefined) {
        database.prepare("UPDATE properties SET basePriceIncludedGuests = ?, updatedAt = datetime('now') WHERE id = ?")
          .run(Math.max(0, Math.trunc(Number(includedGuests) || 0)), propertyId);
      }
    },

    /** A season's date ranges emptied, so a rewrite cannot transiently overlap itself. */
    clearSeasonRanges(propertyId, ruleId) {
      database.prepare("UPDATE pricing_rules SET dateRanges = '[]', startDate = NULL, endDate = NULL WHERE id = ? AND propertyId = ?")
        .run(ruleId, Number(propertyId));
    },
  };
}

module.exports = { create };
