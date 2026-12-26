/**
 * Arrival facts of a property (specs/emails/guest-email-texts-made-simple.md rules 1–2).
 *
 *   GET /api/properties/:id/arrival-facts   { address, mapUrl, accessFr, accessEn, hasAccessCode }
 *   PUT /api/properties/:id/arrival-facts   same fields; `accessCode` absent or null = kept, '' = cleared
 *
 * The key-box code is never sent back: the form shows it masked (MaskedTextField).
 */

const arrivalFactsModel = require('../models/propertyArrivalFactsModel');
const { isOptionalText } = require('../../../shared/bodyText');
const propertyArrivalFactsControllerModel = require('../models/propertyArrivalFactsControllerModel');

const FIELDS = ['address', 'mapUrl', 'accessFr', 'accessEn', 'accessCode'];
const SECRETS = ['accessCode'];

function buildController({ database }) {
  const model = () => arrivalFactsModel.buildModel(database);
  const exists = (id) => Boolean(propertyArrivalFactsControllerModel.findPropertiesById(database, Number(id)));

  function get(req, res) {
    if (!exists(req.params.id)) return res.status(404).json({ error: 'PROPERTY_NOT_FOUND' });
    return res.json(model().forForm(req.params.id));
  }

  function save(req, res) {
    if (!exists(req.params.id)) return res.status(404).json({ error: 'PROPERTY_NOT_FOUND' });
    const body = req.body || {};
    const patch = {};
    for (const key of FIELDS) {
      if (body[key] === undefined) continue;
      if (!isOptionalText(body[key])) return res.status(422).json({ errors: { [key]: 'Texte attendu.' } });
      // Hosting-h2 rule 18 — a null clears no secret: only the empty field the form sends does.
      if (body[key] === null && SECRETS.includes(key)) continue;
      if (String(body[key] ?? '').length > arrivalFactsModel.MAX_LENGTH) {
        return res.status(422).json({ errors: { [key]: `${arrivalFactsModel.MAX_LENGTH} caractères au plus` } });
      }
      patch[key] = body[key];
    }
    model().save(req.params.id, patch);
    return res.json(model().forForm(req.params.id));
  }

  return { get, save };
}

module.exports = { buildController };
