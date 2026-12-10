/**
 * devisPrefillForm(form) — the stay form carried to a new devis by « Créer un devis ».
 * The sold hours go with it, never the placed sessions: a devis holds no slot
 * (specs/devis/devis-accept-to-reservation.md rule 11). A devis is always a direct sale
 * (devis-extras-parity-and-price-lock rule 23): the platform and its statement figures stay behind.
 */
const PLATFORM_STATEMENT_FIELDS = [
  'platformCommissionAmount', 'acompteCommissionAmount', 'platformGrossAmount',
  'platformPayoutAmount', 'platformTouristTaxAmount', 'platformOptionsAmount',
];

export function devisPrefillForm(form) {
  const carried = { ...form, platform: 'direct', selectedResources: (form.selectedResources || []).map((line) => ({ ...line, sessions: [] })) };
  PLATFORM_STATEMENT_FIELDS.forEach((key) => { if (key in carried) carried[key] = ''; });
  return carried;
}
