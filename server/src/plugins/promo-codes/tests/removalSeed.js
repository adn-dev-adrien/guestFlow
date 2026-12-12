// specs/plugins/plugin-removal-resilience.md rule 11 — a code, its target and one held use.
module.exports = {
  seed(db) {
    // date-literal-ok: the suite runs on its own injected clock, never the real today
    db.prepare("INSERT INTO promo_codes (code, mode, value, startsAt, endsAt) VALUES ('REMOVAL25', 'percent', 15, '2030-01-01 00:00', '2030-12-31 23:59')").run();
    const codeId = db.prepare("SELECT id FROM promo_codes WHERE code = 'REMOVAL25'").get().id;
    db.prepare("INSERT INTO promo_code_targets (codeId, kind, itemId) VALUES (?, 'lodging', NULL)").run(codeId);
    db.prepare("INSERT INTO promo_code_uses (codeId, kind, ref, discountCents, state, at) VALUES (?, 'lodging', 'lodging:removal', 1200, 'held', datetime('now'))").run(codeId);
  },
};
