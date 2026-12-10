/**
 * The first / last name of a client typed as one `name` (specs/resources/outside-booking-client-record.md rule 11): split on the first space,
 * « Marie Dupont » → Marie / Dupont. A single word is the last name (a client row is sorted and matched by it).
 * `{ firstName, lastName }` given apart win over `name`.
 */
function namesOf(customer = {}) {
  const first = String(customer.firstName || '').trim();
  const last = String(customer.lastName || '').trim();
  if (first || last) return { firstName: first, lastName: last };
  const [head, ...rest] = String(customer.name || '').trim().split(/\s+/).filter(Boolean);
  if (!head) return { firstName: '', lastName: '' };
  return rest.length ? { firstName: head, lastName: rest.join(' ') } : { firstName: '', lastName: head };
}

module.exports = { namesOf };
