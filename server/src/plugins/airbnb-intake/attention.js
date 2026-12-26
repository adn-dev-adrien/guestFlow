/** The Airbnb mails to check, and the scheduled messages to copy again, as subjects of the home (specs/planning/shell-and-home-day-first.md rules 6, 9; mail cap: rule 32). */
const sdk = require('../sdk');

// specs/platforms/airbnb-scheduled-messages.md rule 13 — the payload is `scheduledMessages.staleMessages`.
function summarizeStaleMessages(payload) {
  const count = Number(payload && payload.count) || 0;
  if (!count) return null;
  const detail = payload.properties.map((p) => `${p.name} : ${p.titles.join(', ')}`).join(' · ');
  return { count, title: `Messages Airbnb à recopier : ${count}`, detail, severity: 'todo' };
}

module.exports = { summarize: sdk.mailIntake.summarizeMails('Airbnb'), summarizeStaleMessages };
