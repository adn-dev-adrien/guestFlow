/**
 * The first / last name of a client typed as one `name` (specs/resources/outside-booking-client-record.md rule 11): split on the first space,
 * « Marie Dupont » → Marie / Dupont. A single word is the first name (the greeting reads it; the last name stays empty).
 * `{ firstName, lastName }` given apart win over `name`.
 */
function namesOf(customer = {}) {
  const first = String(customer.firstName || '').trim();
  const last = String(customer.lastName || '').trim();
  if (first || last) return { firstName: first, lastName: last };
  const [head, ...rest] = String(customer.name || '').trim().split(/\s+/).filter(Boolean);
  if (!head) return { firstName: '', lastName: '' };
  return rest.length ? { firstName: head, lastName: rest.join(' ') } : { firstName: head, lastName: '' };
}

// The names stored when a session has no real client name: the migration's « Client séance n° <id> » and the gift voucher use's « Bénéficiaire du bon cadeau » (outsideOffer stores it as a last name).
// A greeting never says them.
const PLACEHOLDER_LAST_NAME = /^(Client séance n° \d+|Bénéficiaire du bon cadeau)$/;
const isPlaceholderName = (name) => PLACEHOLDER_LAST_NAME.test(String(name || '').trim());

module.exports = { namesOf, isPlaceholderName };
