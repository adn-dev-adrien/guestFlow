/**
 * Laundry manual additions controller — the GET list behind `/api/laundry/manual-additions`. The line is
 * written through `PUT /api/laundry/drop-off/:date` (dropOffController.js), which derives it from the
 * quantity the operator types; the former PUT here is gone (specs/linen/laundry-inline-quantities.md §4.1).
 *
 * Spec: specs/linen/manual-laundry-additions.md §4.3.
 */

function createController(additionsModel) {
  return {
    /** GET /api/laundry/manual-additions → { additions: { 'YYYY-MM-DD': {…6 counts} } } (non-empty only). */
    listAdditions(req, res) {
      return res.json({ additions: additionsModel.listAll() });
    },
  };
}

module.exports = { create: createController };
