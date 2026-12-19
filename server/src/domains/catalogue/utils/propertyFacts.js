/**
 * The facts of a property the guest emails state, and those nobody gave yet
 * (specs/emails/guest-email-texts-made-simple.md rule 28). Pure.
 *
 * The start assistant creates a property without asking for its deposit (`caution`). That fact is « pending » (`properties.pendingFacts`,
 * comma-separated) and every sentence built on it is left out until the owner answers: an email never asserts what nobody said. What the
 * stay includes (cleaning, towels, bed linen) is never asked: the property's options say it (specs/settings/settings-fewer-fields.md rule 22).
 *
 *   PENDABLE                      the facts that can be pending
 *   pendingFactsOf(property)      Set of the pending facts
 *   withoutPending(list, facts)   the stored value once `facts` are answered
 */

const PENDABLE = Object.freeze(['caution']);

function pendingFactsOf(property) {
  const raw = property && property.pendingFacts != null ? String(property.pendingFacts) : '';
  return new Set(raw.split(',').map((f) => f.trim()).filter((f) => PENDABLE.includes(f)));
}

function withoutPending(raw, answered) {
  const gone = new Set(answered);
  return [...pendingFactsOf({ pendingFacts: raw })].filter((f) => !gone.has(f)).join(',');
}

module.exports = { PENDABLE, pendingFactsOf, withoutPending };
