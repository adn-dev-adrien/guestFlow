/**
 * The included services of a « several properties » stay (specs/reservations/multi-property-stays.md rule 17, tourist-tax-included-services-deduction.md rules 4-5).
 *
 * A service included in the rate (a property default marked « offerte ») that a stored stay carries cannot be dropped by a save: the fiche locks its switch ON and the
 * server makes it a guarantee. On a multi stay « included » belongs to one property — the default of La Granja says nothing about the same article at Aventura — so the
 * guard reads each line's own property (a line naming none belongs to the stay's lead), never the lead's defaults alone. Pure: the caller injects `defaultsModel`
 * (`listForProperty(propertyId)` → [{ optionId, offered }]) and the two line lists. A line sold for the whole stay (`stayWide`, composed-stay-shared-options rule 7) is judged against every
 * included property (`includedPropertyIds`) and put back as `{ optionId, stayWide: true }`.
 *
 *   carriedIncludedServicesToRestore({ leadPropertyId, carriedLines, submittedLines, defaultsModel })
 *     carriedLines / submittedLines  [{ optionId, propertyId? }] — what the stored stay holds / what the save carries
 *   → [{ optionId, propertyId }] the lines to put back, once each. Nothing is ever added that the stay did not already carry (reservation-option-immutability rules 3-4).
 */

function carriedIncludedServicesToRestore({
  leadPropertyId, carriedLines, submittedLines, defaultsModel, includedPropertyIds = [],
}) {
  const isStay = (line) => Number(line.stayWide || 0) === 1 || line.stayWide === true;
  const ownerOf = (line) => Number(line.propertyId != null && line.propertyId !== '' ? line.propertyId : leadPropertyId);
  const keyOf = (line) => (isStay(line) ? `stay:${Number(line.optionId)}` : `${ownerOf(line)}:${Number(line.optionId)}`);
  const included = new Map();
  const includedOn = (propertyId) => {
    if (!included.has(propertyId)) {
      included.set(propertyId, new Set((defaultsModel.listForProperty(propertyId) || []).filter((d) => d.offered).map((d) => Number(d.optionId))));
    }
    return included.get(propertyId);
  };
  const submitted = new Set((submittedLines || []).map(keyOf));
  const restored = new Map();
  (carriedLines || []).forEach((line) => {
    const key = keyOf(line);
    if (isStay(line)) {
      // Composed-stay-shared-options rule 7 — the common line is included when an included property's default offers it.
      const included = includedPropertyIds.some((propertyId) => includedOn(Number(propertyId)).has(Number(line.optionId)));
      if (included && !submitted.has(key) && !restored.has(key)) restored.set(key, { optionId: Number(line.optionId), stayWide: true });
      return;
    }
    if (includedOn(ownerOf(line)).has(Number(line.optionId)) && !submitted.has(key) && !restored.has(key)) {
      restored.set(key, { optionId: Number(line.optionId), propertyId: ownerOf(line) });
    }
  });
  return [...restored.values()];
}

module.exports = { carriedIncludedServicesToRestore };
