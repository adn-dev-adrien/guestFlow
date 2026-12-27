/**
 * Operator absences (specs/pricing/hourly-absences.md rules 1, 3, 4, 16; specs/pricing/closures-absences-split.md rules 6, 12): list, create, update, delete, and what is
 * already booked inside a range, asked before Save. It warns and never blocks.
 *
 * `buildController({ model, impactOf, now })` lets a test drive it on an in-memory database and a fixed clock.
 */

const { rangeRefusal, periodLabel, absenceStatus, durationLabel } = require('../utils/operatorAbsenceRules');
const { sentenceCase } = require('../../../shared/textFormatters');
const { isOptionalText } = require('../../../shared/bodyText');
const { composeWording } = require('../utils/closuresWording');
const { toParisIso } = require('../../reservations/utils/stayWindow');

const DEFAULT_LABEL = 'Absence';

function buildController({ model, impactOf, wordingOf = () => require('../ports/absenceImpact').wording(), now = () => new Date() }) {
  const nowMoment = () => toParisIso(now()).slice(0, 16);

  function readBody(req) {
    const body = req.body || {};
    const labelRefused = !isOptionalText(body.label);
    return {
      labelRefused,
      label: labelRefused ? '' : sentenceCase(body.label || DEFAULT_LABEL) || DEFAULT_LABEL,
      startAt: typeof body.startAt === 'string' ? body.startAt : '',
      endAt: typeof body.endAt === 'string' ? body.endAt : '',
    };
  }

  function refusalOf({ labelRefused, startAt, endAt }, { excludeId = null, stored = null } = {}) {
    const error = rangeRefusal(startAt, endAt, { now: nowMoment(), stored });
    if (error) return { status: 400, body: { error, code: 'INVALID_RANGE' } };
    if (labelRefused) return { status: 400, body: { error: 'Libellé invalide.', code: 'INVALID_LABEL' } };
    if (model.findOverlap(startAt, endAt, excludeId)) {
      return { status: 409, body: { error: 'Cette période chevauche déjà une absence.', code: 'ABSENCE_OVERLAP' } };
    }
    return null;
  }

  const notFound = (res) => res.status(404).json({ error: 'Absence introuvable.' });

  function list(req, res) {
    const at = nowMoment();
    return res.json(model.list().map((row) => ({
      id: row.id, label: row.label, startAt: row.startAt, endAt: row.endAt, periodLabel: periodLabel(row, at), status: absenceStatus(row, at), durationLabel: durationLabel(row),
    })));
  }

  function conflicts(req, res) {
    const startAt = req.query.startAt ? String(req.query.startAt) : '';
    const endAt = req.query.endAt ? String(req.query.endAt) : '';
    // A read: the range only has to be a range, so an absence already over can still be opened and looked at.
    const error = rangeRefusal(startAt, endAt, { now: nowMoment(), stored: { startAt, endAt } });
    if (error) return res.status(400).json({ error, code: 'INVALID_RANGE' });
    // Rule 12 — the nights line is the core's own: an absence never touches them.
    // The absence being edited is read at its typed dates, not its stored ones.
    const excludeId = Number(req.query.excludeId) || null;
    // `refusal`: what a save of this range would answer (a period already over, an overlap), so the dialog says it before the click.
    const refused = refusalOf({ startAt, endAt }, { excludeId, stored: excludeId ? model.findById(excludeId) : null });
    const found = impactOf({ startAt, endAt, ...(excludeId ? { excludeId } : {}) });
    return res.json({ ...found, titles: wordingOf().groups, effects: [...(found.effects || []), 'Nuits : toujours réservables.'], refusal: refused ? refused.body.error : '' });
  }

  // Rule 19 — the words of both sections: the core's nights lines, the live plugins' own.
  const wording = (req, res) => res.json(composeWording(wordingOf()));

  function create(req, res) {
    const input = readBody(req);
    const refusal = refusalOf(input);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    return res.json({ id: model.insert(input).id });
  }

  function update(req, res) {
    const id = Number(req.params.id);
    const stored = model.findById(id);
    if (!stored) return notFound(res);
    const input = readBody(req);
    const refusal = refusalOf(input, { excludeId: id, stored });
    if (refusal) return res.status(refusal.status).json(refusal.body);
    model.update(id, input);
    return res.json({ ok: true });
  }

  function remove(req, res) {
    const id = Number(req.params.id);
    if (!model.findById(id)) return notFound(res);
    model.delete(id);
    return res.json({ ok: true });
  }

  return {
    list, conflicts, wording, create, update, delete: remove,
  };
}

const defaultController = buildController({
  model: require('../models/operatorAbsencesModel'),
  impactOf: (range) => require('../ports/absenceImpact').impactOf(range),
});

module.exports = { ...defaultController, buildController };
