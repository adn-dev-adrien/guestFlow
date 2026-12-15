/**
 * Onboarding model — `app_settings.onboardingCompletedAt` (specs/plugins/plugins-phase-p-productisation.md
 * §3.D rules 20–22). Empty means the start assistant is still open.
 *
 * `app_settings.onboardingPropertyId` is the property the assistant created (rule 29).
 *
 * API: buildModel(db) → { isOpen(), complete(), assistantPropertyId(), setAssistantProperty(id) }
 */

function buildModel(database) {
  function isOpen() {
    try {
      const row = database.prepare('SELECT onboardingCompletedAt AS at FROM app_settings LIMIT 1').get();
      return !row || !row.at;
    } catch {
      return false;
    }
  }

  function complete() {
    database.prepare(`
      INSERT INTO app_settings (id, onboardingCompletedAt) VALUES (1, datetime('now'))
      ON CONFLICT (id) DO UPDATE SET onboardingCompletedAt = COALESCE(onboardingCompletedAt, excluded.onboardingCompletedAt)
    `).run();
  }

  function assistantPropertyId() {
    try { return (database.prepare('SELECT onboardingPropertyId AS id FROM app_settings ORDER BY id LIMIT 1').get() || {}).id; } catch { return null; }
  }

  function setAssistantProperty(id) {
    database.prepare(`INSERT INTO app_settings (id, onboardingPropertyId) VALUES (1, @id)
      ON CONFLICT (id) DO UPDATE SET onboardingPropertyId = @id`).run({ id });
  }

  return { isOpen, complete, assistantPropertyId, setAssistantProperty };
}

module.exports = { buildModel };
