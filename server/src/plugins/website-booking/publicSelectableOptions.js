/**
 * The options a visitor may choose for a property — what `GET /properties/:id/options` lists, and
 * the only ids `POST /quote` and `POST /booking-requests` accept (specs/site/public-api.md rule 14: until
 * the 2026-10-27 audit they accepted any option applicable to the property, internal-only and
 * negative-priced ones included).
 */

const sdk = require('../sdk');

const { isClientVisibleOption } = sdk.coreModule('optionVisibility');
const { dayReached } = sdk.coreModule('stayClock');

/**
 * Option ids that are OFFERED defaults for a property — included in the price, not a client choice,
 * so they must not surface as selectable on the public booking form
 * (specs/options/property-default-option-applicability.md rule 4). Guarded for schemas without the table.
 */
function offeredDefaultOptionIds(db, propertyId) {
  try {
    return new Set(
      db.prepare('SELECT optionId FROM read_property_option_defaults WHERE propertyId = ? AND offered = 1')
        .all(Number(propertyId)).map((row) => Number(row.optionId))
    );
  } catch { return new Set(); }
}

/**
 * Model rows (unprojected) of the options a visitor may pick, in the model's order. The caller hands
 * in its own `db` and `optionsModel`, the ones it reached through the SDK.
 */
function publicSelectableOptions(propertyId, { db, optionsModel }) {
  const excluded = offeredDefaultOptionIds(db, propertyId);
  return optionsModel.listForProperty(Number(propertyId))
    .filter((opt) => !excluded.has(Number(opt.id)))
    // Internal-only options (specs/linen/laundry-bath-mat.md §3 rule 11) never reach the public catalog.
    // Filtered BEFORE grouping so a category whose options are all internal yields no group at all
    // (specs/options/option-categories.md §3 rule 14).
    .filter(isClientVisibleOption)
    // A visitor never picks a price reduction.
    .filter((opt) => !(Number(opt.price) < 0))
    // The bathrobe is sold with the bath, at the arrival SAS and in the guest app, never in the lodging tunnel
    // (specs/linen/bathrobe-stay-option.md rule 20).
    .filter((opt) => Number(opt.countsAsBathrobe || 0) !== 1);
}

/**
 * A policy is bought before the arrival day (meetch rule 14): a quote or a request whose arrival is today or earlier carries no insurance line, whatever a stale page or the
 * catalogue's question sent (loop dec3 insurance-3). Drops it from `value.options`.
 */
function dropInsuranceFromArrivalDay(value, { optionsModel, todayIso }) {
  if (!dayReached(value.startDate, todayIso)) return;
  const option = optionsModel.getCancellationInsurance(Number(value.propertyId), { dynamicPrice: true }); // found by its flag whatever its static price: a live processor sells it at 0
  if (option) value.options = (value.options || []).filter((line) => Number(line.optionId) !== Number(option.id));
}

module.exports = { publicSelectableOptions, dropInsuranceFromArrivalDay };
