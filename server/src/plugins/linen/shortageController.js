/**
 * The Dashboard's linen shortage alert (specs/linen/linen-inventory-shortage-tracking.md §4.1), served at
 * its core URL by the `linen` plugin (specs/plugins/plugins-phase-2-hosts.md rule 15, gap 1).
 */

const TYPE_LABELS = Object.freeze({
  single: 'Drap simple',
  double: 'Drap double',
  baby:   'Drap bébé',
  large:  'Serviette grande',
  medium: 'Serviette moyenne',
  small:  'Serviette petite',
  bathMat: 'Tapis de bain',
  bathrobe: 'Peignoirs',
});

function buildController({
  linenInventoryModel: injectedLinenInventoryModel,
  reservationsModel: injectedReservationsModel,
}) {
  return {
    /**
     * GET /api/dashboard/linen-shortage
     *
     * Returns a grouped-by-type list of every projected shortage in the horizon. Hidden when
     * no shortage is found.
     *
     * Payload shape:
     *   {
     *     horizon: 'YYYY-MM-DD' | null,
     *     shortagesByType: [
     *       {
     *         type: 'single', label: 'Drap simple',
     *         firstShortageDate: 'YYYY-MM-DD',
     *         maxMissing: 3,
     *         lastShortageDate: 'YYYY-MM-DD' | null,  // last day of the FIRST spell (null while it runs at the horizon)
     *         laterShortage: boolean,                  // another spell follows the first one
     *         impactedReservations: [{ id, clientName, startDate, endDate }, ...],
     *       },
     *       ...
     *     ]
     *   }
     */
    linenShortage(req, res) {
      const result = injectedLinenInventoryModel.simulate();
      if (!result) return res.json({ horizon: null, shortagesByType: [] });

      const typesWithShortage = Object.entries(result.shortagesByType)
        .filter(([, agg]) => agg.firstDate && agg.maxMissing > 0);
      if (typesWithShortage.length === 0) {
        return res.json({ horizon: result.horizon, shortagesByType: [] });
      }

      // Resolve impacted reservation details (client name + dates) via the reservations model.
      // One batched query for all impacted ids across all types — cheaper than N point reads.
      const allImpactedIds = new Set();
      for (const [, agg] of typesWithShortage) {
        for (const id of agg.impactedReservationIds) allImpactedIds.add(id);
      }
      const rows = typeof injectedReservationsModel.findClientNamesByIds === 'function'
        ? injectedReservationsModel.findClientNamesByIds(Array.from(allImpactedIds))
        : [];
      const reservationsById = new Map(rows.map((r) => [Number(r.id), r]));
      const resolveReservation = (id) => {
        const r = reservationsById.get(Number(id));
        if (!r) return { id, clientName: `#${id}`, startDate: '', endDate: '' };
        const firstName = String(r.firstName || '').trim();
        const lastName = String(r.lastName || '').trim();
        const clientName = `${firstName} ${lastName}`.trim() || `#${id}`;
        return { id, clientName, startDate: r.startDate || '', endDate: r.endDate || '' };
      };

      const shortagesByType = typesWithShortage.map(([type, agg]) => ({
        type,
        label: TYPE_LABELS[type] || type,
        firstShortageDate: agg.firstDate,
        maxMissing: agg.maxMissing,
        lastShortageDate: agg.lastShortageDate || null,
        laterShortage: Boolean(agg.laterShortage),
        impactedReservations: agg.impactedReservationIds.map(resolveReservation),
      }));

      return res.json({ horizon: result.horizon, shortagesByType });
    },
  };
}

module.exports = { buildController };
