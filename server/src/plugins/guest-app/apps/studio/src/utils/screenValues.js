/**
 * A screen's values as the Studio drafts them (specs/guest-app/guest-app-studio-subject-interface.md rules 9-10): flat, keyed by field key, one value per
 * field. Pure: the descriptor in, the draft's shape and the save's payload out. Which fields are drafted is a property of their type — the composite
 * types that save through their own operations (the booklet, the places, the photos, the demo link, the QR codes) are never part of a draft.
 */

/** The types whose value the bar's Save writes. */
const DRAFT_TYPES = new Set([
  'switch', 'text', 'bilingualText', 'url', 'number', 'choice', 'checkboxes', 'media', 'position', 'rows', 'moduleList', 'weeklyHours', 'dateExceptions', 'shopItems', 'homeBlocks', 'bedPlan',
]);

export const allFields = (screen) => screen.sections.flatMap((section) => section.fields);

export const isDraftable = (field) => DRAFT_TYPES.has(field.type) && !field.readOnly;

/** A rows value with every sub-field present (an empty optional sub-field is not stored, but the form needs the key). */
function normalise(field, value) {
  if (field.type === 'rows') return (value || []).map((row) => Object.fromEntries(field.props.fields.map((sub) => [sub.key, (row && row[sub.key]) ?? ''])));
  return value;
}

/** What the draft holds for a field when nothing was typed yet. */
export function valuesOf(screen) {
  return Object.fromEntries(allFields(screen).map((field) => [field.key, normalise(field, field.value)]));
}

/** The part of a value the server judges: the Studio sends back `[{ key, on }]` for the modules, and what changed for the shop. */
export function payloadOf(field, value) {
  if (field.type === 'moduleList') return (value || []).map(({ key, on }) => ({ key, on }));
  if (field.type === 'shopItems') {
    return (value || []).map((item) => ({
      kind: item.kind,
      id: item.id,
      sold: item.sold,
      mediaId: item.mediaId,
      shortDescriptionFr: item.shortDescriptionFr,
      shortDescriptionEn: item.shortDescriptionEn,
      maxQuantity: item.maxQuantity,
      needsStaff: item.needsStaff,
      leadMinutes: item.leadMinutes,
    }));
  }
  return value;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a field's value in the draft differs from the saved one. */
export const differs = (field, draft, saved) => !same(payloadOf(field, draft), payloadOf(field, saved));

/** The `{ key: payload }` of every drafted field, the body of a save and of a preview. */
export function payloadOfDraft(screen, draft) {
  return Object.fromEntries(allFields(screen).filter(isDraftable).map((field) => [field.key, payloadOf(field, draft[field.key])]));
}

/** `visibleWhen` of a field against the draft (the server judges the same rule). */
export function isVisible(field, draft) {
  if (field.hidden) return false;
  const rule = field.visibleWhen;
  if (!rule) return true;
  const current = draft[rule.field];
  return Array.isArray(rule.equals) ? rule.equals.includes(current) : current === rule.equals;
}
