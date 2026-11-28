/**
 * devisPrefillForm(form) — the stay form carried to a new devis by « Créer un devis ».
 * The sold hours go with it, never the placed sessions: a devis holds no slot
 * (specs/devis/devis-accept-to-reservation.md rule 11).
 */
export function devisPrefillForm(form) {
  return { ...form, selectedResources: (form.selectedResources || []).map((line) => ({ ...line, sessions: [] })) };
}
