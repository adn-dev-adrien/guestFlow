/**
 * The merged « Ménage » line of a composed stay's summary (specs/reservations/multi-property-stays.md rule 18): each included property sells its own cleaning, the
 * summary shows ONE line whose detail lists each property's own amount. The server decides what is a cleaning (`isCleaningOption`) and adds the totals; the client
 * only renders the answer.
 *
 *   cleaningSummaryOf({ optionLines, optionsByProperty, groups }) → { total, lines: [{ optionId, propertyId, propertyName, totalPrice }] } | null
 *     optionLines        the quote's option lines (those sold on a property carry `propertyId`)
 *     optionsByProperty  Map(propertyId → Map(optionId → option)), the catalogue each line is priced from
 *     groups             [{ propertyId, name }], the properties' names as the composition reads them
 *   → null unless two properties or more sell a cleaning (one cleaning needs no merging).
 */

const { isCleaningOption } = require('../../pricing/utils/cleaningOption');
const { roundMoney } = require('../../../shared/money');

function cleaningSummaryOf({ optionLines, optionsByProperty, groups }) {
  if (!optionsByProperty) return null;
  const names = new Map((groups || []).map((group) => [Number(group.propertyId), group.name]));
  const lines = (optionLines || [])
    .filter((line) => line && !line.isCustom && line.propertyId != null)
    .filter((line) => isCleaningOption((optionsByProperty.get(Number(line.propertyId)) || new Map()).get(Number(line.optionId))))
    .map((line) => ({ optionId: Number(line.optionId), propertyId: Number(line.propertyId), propertyName: names.get(Number(line.propertyId)) || '', totalPrice: roundMoney(Number(line.totalPrice) || 0) }));
  if (lines.length < 2) return null;
  return { total: roundMoney(lines.reduce((sum, line) => sum + line.totalPrice, 0)), lines };
}

module.exports = { cleaningSummaryOf };
