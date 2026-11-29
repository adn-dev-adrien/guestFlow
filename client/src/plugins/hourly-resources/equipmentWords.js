// The words of an equipment per person, from the article's own name (specs/resources/per-person-equipment.md rules 19, 22): the plugin knows no article, the operator names it.
const plural = (label) => {
  const text = String(label || '').trim();
  return /[sxz]$/i.test(text) ? text : `${text}s`;
};

/** « Peignoirs » — the field label of a session's count. */
export const countLabel = (label) => plural(label);

/** « 3 peignoirs », « 1 peignoir » — what the planning shows to prepare; empty when there is nothing to hand out. */
export function prepareText(equipment) {
  if (!equipment || !(Number(equipment.count) > 0)) return '';
  const name = String(equipment.label || '').toLowerCase();
  return `${equipment.count} ${Number(equipment.count) > 1 ? plural(name) : name}`;
}
