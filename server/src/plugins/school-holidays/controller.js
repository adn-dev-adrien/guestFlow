/**
 * School holidays controller — orchestrates list/create/update/delete, sync trigger,
 * with a fixed cadence (specs/settings/settings-rationalization.md rule 13). Wraps validation + locking semantics.
 */

const { validatePeriod } = require('./validation');
const { periodStatus, periodOrigin, zoneLabels } = require('./periodView');

// deps: { model, sentenceCase, sync(), today() } — injected by the plugin's register.
function createController({ model, sentenceCase, sync: runSync, today }) {
  function readPeriodBody(body = {}) {
    return {
      label: typeof body.label === 'string' ? sentenceCase(body.label) : '',
      zoneA_start: body.zoneA_start || null,
      zoneA_end: body.zoneA_end || null,
      zoneB_start: body.zoneB_start || null,
      zoneB_end: body.zoneB_end || null,
      zoneC_start: body.zoneC_start || null,
      zoneC_end: body.zoneC_end || null,
    };
  }

  function list(req, res) {
    const day = today();
    const periods = model.list().map((row) => ({ ...row, status: periodStatus(row, day), origin: periodOrigin(row), zoneLabels: zoneLabels(row, day) }));
    const syncState = model.getSyncState();
    res.json({ periods, syncState });
  }

  function create(req, res) {
    const payload = readPeriodBody(req.body);
    const error = validatePeriod(payload);
    if (error) {
      return res.status(400).json({ error, code: 'INVALID_PERIOD' });
    }
    const { id } = model.insert(payload);
    res.json({ id });
  }

  function update(req, res) {
    const id = Number(req.params.id);
    const existing = model.findById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Période introuvable.' });
    }
    const payload = readPeriodBody(req.body);
    const error = validatePeriod(payload, { stored: existing });
    if (error) {
      return res.status(400).json({ error, code: 'INVALID_PERIOD' });
    }
    model.update(id, payload);
    // Lock the row from future auto-syncs if it was officially imported.
    if (existing.externalRef) {
      model.lock(id);
    }
    res.json({ ok: true });
  }

  function unlock(req, res) {
    const id = Number(req.params.id);
    const ok = model.unlock(id);
    if (!ok) {
      return res.status(404).json({ error: 'Période introuvable.' });
    }
    res.json({ ok: true });
  }

  function remove(req, res) {
    const id = Number(req.params.id);
    const ok = model.remove(id);
    if (!ok) {
      return res.status(404).json({ error: 'Période introuvable.' });
    }
    res.json({ ok: true });
  }

  async function sync(req, res) {
    try {
      res.json(await runSync());
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err?.message || 'Erreur de synchronisation.') });
    }
  }

  return { list, create, update, unlock, remove, sync };
}

module.exports = { createController };
