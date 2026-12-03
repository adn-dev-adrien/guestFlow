/**
 * The count of the stay's bathrobes (specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis). Pure.
 *
 * The article is priced per unit: its line's `quantity` is the number of bathrobes. That row holds two parts, the STAY's
 * bathrobes and the SESSIONS' managed ones (per-person-equipment rule 20); rules 4-5 govern the stay part only.
 *   default   adults + teens (never children, never babies), at least 1
 *   bounds    1 .. max(party, capacity); 0 is removing the stay part
 *   follows   an untouched count follows the party (`countFollowsParty`), a typed one stays as typed
 */

const whole = (value) => Math.max(0, Math.floor(Number(value) || 0));
const sent = (value) => value !== undefined && value !== null && value !== '';

/** The default stay count of a party: adults + teens, at least one. */
const bathrobeDefault = ({ adults, teens }) => Math.max(1, whole(adults) + whole(teens));

/**
 * @param {object} p
 * @param {*}      p.asked        the row's quantity as sent (stay part + sessions part); absent = « no count sent »
 * @param {*}      [p.follows]    true = untouched (the count is the default), false = typed; absent = the count decides (equal to the default = follows)
 * @param {number} p.adults
 * @param {number} p.teens
 * @param {number} p.persons      the party the engine counts
 * @param {number} p.maxGuests    the property's capacity
 * @param {number} [p.sessions]   the units of the row managed by the stay's sessions
 * @returns {{ quantity, stayCount, sessionsCount, countDefault, countMax, countFollowsParty }}
 */
function resolveBathrobeCount({
  asked, follows, adults, teens, persons, maxGuests, sessions = 0,
}) {
  const countDefault = bathrobeDefault({ adults, teens });
  const countMax = Math.max(1, whole(persons), whole(maxGuests));
  const sessionsCount = whole(sessions);
  const holds = sent(asked) ? Math.max(0, Math.floor(Number(asked))) : null;
  const stayAsked = holds === null || !Number.isFinite(holds) ? null : Math.max(0, holds - sessionsCount);
  let countFollowsParty;
  if (stayAsked === null) countFollowsParty = true;
  else if (follows === undefined || follows === null || follows === '') countFollowsParty = stayAsked === countDefault;
  else countFollowsParty = Number(follows) === 1 || follows === true;
  let stayCount;
  if (countFollowsParty) stayCount = countDefault;
  else stayCount = stayAsked === 0 ? 0 : Math.min(countMax, Math.max(1, stayAsked));
  return {
    quantity: stayCount + sessionsCount, stayCount, sessionsCount, countDefault, countMax, countFollowsParty: countFollowsParty ? 1 : 0,
  };
}

module.exports = { bathrobeDefault, resolveBathrobeCount };
