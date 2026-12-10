/**
 * Booking → form hydration (specs/devis/devis-extras-parity-and-price-lock.md §4.2).
 *
 * A devis and a reservation are the same row with the same children, and `ReservationPage` is the same
 * form for both — but each load path used to map the API payload into form state on its own. The devis
 * branch mapped a strict subset, so re-opening a quote lost the planning-card occurrences, the hourly
 * sessions, the Complément routing and the custom-option ids: the very things the save then dropped.
 *
 * These pure mappers are that shared translation. No fetching, no business rule — the amounts, units and
 * routing are all decided server-side; this only reshapes them for the inputs.
 */

/**
 * Catalogue option lines → `form.selectedOptions`.
 *
 * @param {object[]} options        the booking's `options` array (custom lines included, filtered here)
 * @param {object}   stay           { startDate, endDate, checkInTime, checkOutTime }
 * @param {object[]} catalogue      the property's option catalogue — carries each option's card config
 * @param {function} buildCardGrid  `buildCardGridFromStored`, injected so this module stays dependency-free
 */
export function hydrateSelectedOptions(options, stay, catalogue, buildCardGrid) {
  return (options || []).filter((o) => !o.isCustom && !o.laterLine).map((o) => {
    // Option-driven planning cards (specs/options/option-planning-card.md §3.2): rebuild the working occurrence
    // grid from the stored {date,time}[] so the checklist restores the exact saved selection. The
    // option's catalog config (mode + slots) drives the grid.
    const cat = (catalogue || []).find((c) => Number(c.id) === Number(o.optionId));
    const cardOccurrences = (cat && cat.showsPlanningCard && typeof buildCardGrid === 'function')
      ? buildCardGrid(cat, stay.startDate, stay.endDate, o.cardOccurrences, stay.checkInTime, stay.checkOutTime)
      : undefined;
    return {
      optionId: o.optionId,
      ...(o.propertyId != null ? { propertyId: Number(o.propertyId), offered: Boolean(o.offered) } : {}),
      quantity: o.quantity,
      totalPrice: o.totalPrice,
      originalTotalPrice: o.originalTotalPrice,
      offered: Boolean(o.offered),
      inComplement: Number(o.inComplement || 0) === 1,
      acompteContribTtc: o.acompteContribTtc != null ? Number(o.acompteContribTtc) : null,
      soldeContribTtc: o.soldeContribTtc != null ? Number(o.soldeContribTtc) : null,
      ...(cardOccurrences ? { cardOccurrences } : {}),
      // specs/options/card-option-served-persons.md §3.2 — the served count is the operator's decision, so it
      // must come back on the form line: without it the next save re-bills the whole party.
      ...(o.cardPersons != null ? { cardPersons: Number(o.cardPersons) } : {}),
      ...(o.cardNights != null ? { cardNights: Number(o.cardNights) } : {}),
      // specs/linen/bathrobe-stay-option.md rule 5 — whether the bathrobe's count follows the party is stored with the line.
      ...(cat && Number(cat.countsAsBathrobe || 0) === 1 && o.countFollowsParty != null ? { countFollowsParty: Number(o.countFollowsParty) === 1 ? 1 : 0 } : {}),
    };
  });
}

/**
 * The lines an article was sold on AFTER its first one (specs/pricing/pricing-components.md §3 rule 85; the server flags them `laterLine`) → the wire lines the form
 * carries as they are and sends back with every quote and save: the form edits an article's first line, a later line is changed from « Ventes du
 * séjour ». Each names its `lineId` and its own `offered`, so a save updates that very row.
 */
export function hydrateLaterLines(options, resources) {
  const wire = (o, idKey) => ({
    lineId: Number(o.lineId),
    [idKey]: Number(o[idKey]),
    quantity: Number(o.quantity || 0),
    offered: Boolean(o.offered),
    inComplement: Number(o.inComplement || 0) === 1 ? 1 : 0,
  });
  return {
    laterOptions: (options || []).filter((o) => !o.isCustom && o.laterLine).map((o) => ({
      ...wire(o, 'optionId'),
      ...(Array.isArray(o.cardOccurrences) && o.cardOccurrences.length ? { cardOccurrences: o.cardOccurrences } : {}),
      ...(o.cardPersons != null ? { cardPersons: Number(o.cardPersons) } : {}),
      ...(o.cardNights != null ? { cardNights: Number(o.cardNights) } : {}),
    })),
    laterResources: (resources || []).filter((r) => r.laterLine).map((r) => ({
      ...wire(r, 'resourceId'),
      unitPrice: r.unitPrice,
      sessions: Array.isArray(r.sessions) ? r.sessions : parseSessions(r.sessions),
    })),
  };
}

/** Custom (free-text) lines → `form.customOptions`. */
export function hydrateCustomOptions(options) {
  return (options || []).filter((o) => o.isCustom).map((o, index) => ({
    customKey: String(o.customOptionId || `custom_${index + 1}`),
    customOptionId: o.customOptionId != null ? Number(o.customOptionId) : undefined,
    description: o.title || o.description || '',
    amount: Number(o.originalTotalPrice ?? o.totalPrice ?? 0),
    offered: Boolean(o.offered),
    inComplement: Number(o.inComplement || 0) === 1,
    acompteContribTtc: o.acompteContribTtc != null ? Number(o.acompteContribTtc) : null,
    soldeContribTtc: o.soldeContribTtc != null ? Number(o.soldeContribTtc) : null,
  }));
}

/** Resource lines → `form.selectedResources`, hourly sessions included. */
export function hydrateSelectedResources(resources) {
  return (resources || []).filter((r) => !r.laterLine).map((r) => ({
    resourceId: r.resourceId,
    quantity: r.quantity,
    unitPrice: r.unitPrice,
    billedUnits: r.billedUnits,
    priceType: r.priceType,
    totalPrice: r.totalPrice,
    originalTotalPrice: Number(r.originalTotalPrice ?? r.totalPrice ?? 0),
    offered: Boolean(r.offered),
    inComplement: Number(r.inComplement || 0) === 1,
    acompteContribTtc: r.acompteContribTtc != null ? Number(r.acompteContribTtc) : null,
    soldeContribTtc: r.soldeContribTtc != null ? Number(r.soldeContribTtc) : null,
    // Hourly-scheduled resources (specs/resources/resource-hourly-scheduling.md) — the session editor reads these
    // back; a devis used to drop them, so its « Bain nordique » came back empty and unbilled.
    sessions: Array.isArray(r.sessions) ? r.sessions : parseSessions(r.sessions),
    sessionPlacements: r.sessionPlacements || {},
    storedSessions: Array.isArray(r.sessions) ? r.sessions : parseSessions(r.sessions),
  }));
}

/** The offered catalogue options, as the `Set` the form keeps beside `selectedOptions`. */
export function hydrateOfferedOptionIds(options) {
  // A line sold on a property of a composed stay carries its own `offered` (multi-property-stays rule 17): it never joins the page-wide set.
  return new Set((options || []).filter((o) => !o.isCustom && !o.laterLine && o.propertyId == null && Boolean(o.offered)).map((o) => o.optionId));
}

/**
 * The unit prices a saved booking was sold at, keyed by article id — what the fiche sends back as
 * `lockedOptionUnits` / `lockedResourceUnits` so a re-save can't silently re-price it. Only the
 * catalogue lines carry one: a free line has no article id, and keying it anyway put its unit under
 * « undefined », which priced every new option at that free line's amount (loop t16 S16-1).
 */
export function frozenUnitPrices(lines, idKey) {
  return Object.fromEntries((lines || []).filter((line) => !line.laterLine && !line.isCustom && line[idKey] != null).map((line) => [
    line[idKey],
    line.unitPrice !== undefined
      ? Number(line.unitPrice || 0)
      : (Math.max(0, Number(line.totalPrice || 0)) / Math.max(1, Number(line.quantity || 1))),
  ]));
}

// `sessions` rides the API as a JSON string on payloads that don't parse it server-side.
function parseSessions(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

/**
 * The stored rows of the free lines a save just wrote, keyed by the `customKey` each was sent under (pricing-components rule 94 reading,
 * loop t16 VS16-2): `Map<customKey, { customOptionId, title, sent }>`. A save rewrites the free lines in the order it posted them (blank /
 * 0 € lines are never posted), so the re-read's free lines answer the sent ones one by one; each must carry the sent text, or that text
 * numbered by the save (« Bois (2) »). Anything else — a line sold meanwhile, a different count — answers null: the fiche then keeps what it
 * had and the server matches by text (rule 19).
 */
export function storedCustomIdsByKey(sentLines, storedOptions) {
  const norm = (text) => String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const sent = sentLines || [];
  const stored = (storedOptions || []).filter((o) => o.isCustom);
  if (sent.length === 0 || stored.length !== sent.length) return null;
  const rows = new Map();
  for (let i = 0; i < sent.length; i += 1) {
    const typed = norm(sent[i].description);
    const title = String(stored[i].title || stored[i].description || '').trim();
    const label = norm(title);
    const numbered = label.startsWith(`${typed} (`) && /^\(\d+\)$/.test(label.slice(typed.length + 1));
    if ((label !== typed && !numbered) || stored[i].customOptionId == null) return null;
    rows.set(String(sent[i].customKey), { customOptionId: Number(stored[i].customOptionId), title, sent: String(sent[i].description || '').trim() });
  }
  return rows;
}

/**
 * The fiche's free lines once a save that keeps it open has been re-read (loop t16 VS16-2, VS16-3): each line the save sent takes its row id,
 * and — when its text is still the one sent — the label the save stored, as a reload would show it (« Bois (2) » for a repeated « Bois »).
 * A line whose text changed since keeps that text: the next save reads it as a rename of its row. Without the stored label, a line on the
 * numbered row would post « Bois » and read as a rename onto the other line's label (409 LINE_LABEL_TAKEN). Returns null when nothing applies.
 */
export function adoptStoredCustomLines(customOptions, sentLines, storedOptions) {
  const rows = storedCustomIdsByKey(sentLines, storedOptions);
  if (!rows) return null;
  return (customOptions || []).map((line) => {
    const row = rows.get(String(line.customKey));
    if (!row) return line;
    const unchanged = String(line.description || '').trim() === row.sent;
    return { ...line, customOptionId: row.customOptionId, ...(unchanged ? { description: row.title } : {}) };
  });
}
