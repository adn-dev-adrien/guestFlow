/**
 * The count a visitor may adjust on the site and in the guest app (specs/linen/bathrobe-stay-option.md rules 6, 7). Additive: a line that sends no count is the line it always was
 * for the bath linen (the whole party) and gets the server's default for the bathrobe (adults + teens).
 *
 *   bath linen (autoOptionType `bathroom_linen`)  `persons` = the people served → the engine's `cardPersons`; the line is then « taken » once (quantity 1)
 *   bathrobe (`countsAsBathrobe`)                 `persons` = the number of bathrobes → the engine's `quantity`; sent none, no quantity at all (the connector's `quantity: 1` is
 *                                                 not a choice) and the count follows the party
 *   any other option                              unchanged
 */

/** A count is offered on the bathrobe and on a bath linen priced per person (the count is the people served). */
const isCountedLinen = (option) => Boolean(option) && option.autoOptionType === 'bathroom_linen' && option.priceType === 'per_person';

const whole = (value) => (Number.isInteger(value) && value >= 1 ? value : null);

/** The engine line of one option line of the public API (`{ optionId, quantity, persons? }`), `option` being its catalogue row. */
function engineOptionLine(line, option) {
  const base = { optionId: line.optionId, quantity: line.quantity };
  const persons = whole(line.persons);
  if (option && Number(option.countsAsBathrobe || 0) === 1) {
    return persons ? { optionId: line.optionId, quantity: persons } : { optionId: line.optionId, countFollowsParty: 1 };
  }
  if (isCountedLinen(option) && persons) return { ...base, quantity: 1, cardPersons: persons };
  return base;
}

/** The counts of the quote's lines the visitor may adjust: `[{ optionId, kind, selected, default, min, max }]`, for `kind` `persons` (bath linen) and `bathrobes`. */
function optionCounts({ options, quote }) {
  const party = Number(quote.persons || 0);
  const capacity = Math.max(party, Number(quote.property && quote.property.maxGuests) || 0);
  if (!(party > 0)) return [];
  const lines = new Map((quote.optionLines || []).map((l) => [Number(l.optionId), l]));
  const out = [];
  for (const option of options || []) {
    const line = lines.get(Number(option.id));
    if (Number(option.countsAsBathrobe || 0) === 1) {
      out.push({
        optionId: Number(option.id), kind: 'bathrobes', selected: line ? Number(line.stayCount) : null, default: line ? Number(line.countDefault) : null, min: 1, max: line ? Number(line.countMax) : capacity,
      });
    } else if (isCountedLinen(option)) {
      out.push({
        optionId: Number(option.id), kind: 'persons', selected: line ? Number(line.servedPersons ?? party) : null, default: party, min: 1, max: capacity,
      });
    }
  }
  return out;
}

module.exports = { engineOptionLine, optionCounts };
