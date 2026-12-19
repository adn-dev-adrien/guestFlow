/**
 * The back-office API of the promo codes (specs/site/promo-codes.md rules 1-4, 15-16): the list the page shows (state, uses, discount granted, targets in words),
 * the create / edit / delete / switch gestures with the server's field refusals, the uses of a code, a generated code, the products a code may name.
 */

const rules = require('./rules');

const STATE_LABELS = {
  upcoming: 'À venir', active: 'Actif', ended: 'Terminé', exhausted: 'Épuisé', disabled: 'Désactivé',
};

function createController({
  model, clock, declared, reconcile = () => {},
}) {
  const kindsOf = () => declared().map((t) => ({
    kind: t.kind,
    label: t.label,
    items: (() => { try { return t.items().map((item) => ({ id: Number(item.id), label: String(item.label) })); } catch { return []; } })(),
  }));

  /** Rule 15 — « Séjours : Gîte · Bains »: each kind with all its items or its selection, in words. */
  function targetWords(code, kinds) {
    return code.targets.map((t) => {
      const known = kinds.find((k) => k.kind === t.kind);
      const label = known ? known.label : t.kind;
      if (t.items === 'all') return `${label} : tous`;
      const names = t.items.map((id) => (known && known.items.find((item) => item.id === Number(id)) || {}).label).filter(Boolean);
      return `${label} : ${names.length ? names.join(' · ') : 'sélection vide'}`;
    });
  }

  function view(code, kinds) {
    const stats = model.stats(code.id);
    return {
      id: code.id,
      code: code.code,
      mode: code.mode,
      value: code.value,
      startsAt: code.startsAt,
      endsAt: code.endsAt,
      maxUses: code.maxUses,
      note: code.note,
      disabled: Number(code.disabled) === 1,
      targets: code.targets,
      targetWords: targetWords(code, kinds),
      state: rules.stateOf(code, clock(), stats.used),
      stateLabel: STATE_LABELS[rules.stateOf(code, clock(), stats.used)],
      used: stats.used,
      discountCents: stats.discountCents,
      deletable: !model.everUsed(code.id),
    };
  }

  function list(req, res) {
    reconcile();
    const kinds = kindsOf();
    res.json({ codes: model.list().map((code) => view(code, kinds)), states: STATE_LABELS });
  }

  const refusal = (res, errors) => res.status(400).json({ error: errors[0].message, code: 'INVALID_PROMO_CODE', errors });

  /** Rule 2 — a kind no live seller declares cannot be targeted. */
  function unknownKind(value) {
    const known = new Set(declared().map((t) => t.kind));
    const bad = (value.targets || []).find((t) => !known.has(t.kind));
    return bad ? [{ field: 'targets', message: 'Ce produit n’est pas en vente sur le site.' }] : null;
  }

  function create(req, res) {
    const checked = rules.validateCode(req.body, { clock: clock() });
    if (!checked.ok) return refusal(res, checked.errors);
    const unknown = unknownKind(checked.value);
    if (unknown) return refusal(res, unknown);
    if (model.findByCode(checked.value.code)) return refusal(res, [{ field: 'code', message: 'Ce code existe déjà.' }]);
    const id = model.insert(checked.value);
    return res.status(201).json({ code: view(model.find(id), kindsOf()) });
  }

  function update(req, res) {
    const existing = model.find(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Code introuvable.', code: 'PROMO_CODE_NOT_FOUND' });
    reconcile(existing.id);
    const stats = model.stats(existing.id);
    const body = req.body || {};
    // Rule 3 — the switch is its own gesture: `{ disabled }` alone flips it, whatever the code has done.
    if (Object.keys(body).length === 1 && typeof body.disabled === 'boolean') {
      model.setDisabled(existing.id, body.disabled);
      return res.json({ code: view(model.find(existing.id), kindsOf()) });
    }
    const checked = rules.validateCode(body, {
      clock: clock(), existing, uses: stats.used, everUsed: model.everUsed(existing.id),
    });
    if (!checked.ok) return refusal(res, checked.errors);
    const unknown = unknownKind(checked.value);
    if (unknown) return refusal(res, unknown);
    const sameCode = model.findByCode(checked.value.code);
    if (sameCode && sameCode.id !== existing.id) return refusal(res, [{ field: 'code', message: 'Ce code existe déjà.' }]);
    model.update(existing.id, checked.value);
    if (typeof body.disabled === 'boolean') model.setDisabled(existing.id, body.disabled);
    return res.json({ code: view(model.find(existing.id), kindsOf()) });
  }

  function remove(req, res) {
    const existing = model.find(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Code introuvable.', code: 'PROMO_CODE_NOT_FOUND' });
    if (model.everUsed(existing.id)) return res.status(409).json({ error: 'Ce code a déjà servi : le désactiver plutôt que le supprimer.', code: 'PROMO_CODE_USED' });
    model.remove(existing.id);
    return res.json({ success: true });
  }

  function uses(req, res) {
    const existing = model.find(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Code introuvable.', code: 'PROMO_CODE_NOT_FOUND' });
    reconcile(existing.id);
    return res.json({
      code: existing.code,
      uses: model.usesOf(existing.id).map((use) => ({
        id: use.id, at: use.at, kind: use.kind, state: use.state, discountCents: use.discountCents, subject: use.subject || {},
      })),
    });
  }

  /** Unpaid-quote spec rule 2 — « Libérer »: one held use is given back by hand; a use already confirmed by a stay is refused. */
  function releaseUse(req, res) {
    const existing = model.find(req.params.id);
    const use = existing ? model.usesOf(existing.id).find((u) => u.id === Number(req.params.useId)) : null;
    if (!use) return res.status(404).json({ error: 'Utilisation introuvable.', code: 'PROMO_USE_NOT_FOUND' });
    const by = `user:${req.user && req.user.id ? req.user.id : 'unknown'}`;
    if (!model.releaseUse(use.id, by)) return res.status(409).json({ error: 'Cette utilisation n’est plus réservée : elle ne se libère pas.', code: 'PROMO_USE_NOT_HELD' });
    return res.json({ success: true });
  }

  function generate(req, res) {
    let code = rules.generateCode();
    for (let attempt = 0; attempt < 20 && model.findByCode(code); attempt += 1) code = rules.generateCode();
    res.json({ code });
  }

  const targets = (req, res) => res.json({ targets: kindsOf() });

  return {
    list, create, update, remove, uses, releaseUse, generate, targets,
  };
}

module.exports = { createController, STATE_LABELS };
