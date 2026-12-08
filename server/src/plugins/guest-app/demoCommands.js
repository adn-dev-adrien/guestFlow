/**
 * The simulated commands of the demo sessions (specs/guest-app/guest-app-demo-mode.md rules 13, 23): a light tap or a heating order is accepted, reads
 * `pending` for `settleMs`, then `done` with the switched state. Kept in memory, per session, bounded; the house is never called.
 * Beside them, a bath demo session remembers the hours « Prolonger » added (rule 30), under the choice they were added to.
 */

const SETTLE_MS = 1000;
const MAX_COMMANDS = 50;
const MAX_SESSIONS = 200;

function createDemoCommands({ now = () => new Date(), settleMs = SETTLE_MS } = {}) {
  const sessions = new Map();

  function bookOf(sessionId) {
    const key = Number(sessionId);
    const book = sessions.get(key) || { next: 1, commands: [], extension: null };
    sessions.delete(key);
    sessions.set(key, book);
    while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    return book;
  }

  const stateOf = (command) => (now().getTime() - command.at >= settleMs ? 'done' : 'pending');
  const viewOf = (command) => ({ id: command.id, state: stateOf(command), value: command.value });
  const lightsOf = (book) => book.commands.filter((c) => c.kind !== 'heating');

  return {
    queue(sessionId, {
      equipmentId, value, kind = 'light', payload = null,
    }) {
      const book = bookOf(sessionId);
      const command = {
        id: `demo-${book.next}`, equipmentId, value, kind, payload, at: now().getTime(),
      };
      book.next += 1;
      book.commands.push(command);
      while (book.commands.length > MAX_COMMANDS) book.commands.shift();
      return viewOf(command);
    },

    read(sessionId, id) {
      const command = bookOf(sessionId).commands.find((c) => c.id === String(id));
      return command ? viewOf(command) : null;
    },

    /** The last settled value of each equipment this session switched: the page shows it instead of the house's reading. */
    settled(sessionId) {
      const last = new Map();
      lightsOf(bookOf(sessionId)).filter((c) => stateOf(c) === 'done').forEach((c) => last.set(c.equipmentId, c.value));
      return [...last].map(([equipmentId, value]) => ({ equipmentId, value }));
    },

    /**
     * Rule 22 — the demo's own heating state, `[{ equipmentId, mode, setpoint }]`: the last settled order of each heating; an order to frost keeps the setpoint the
     * room had, so switching back on returns to it.
     */
    settledHeating(sessionId) {
      const last = new Map();
      bookOf(sessionId).commands.filter((c) => c.kind === 'heating' && stateOf(c) === 'done').forEach((c) => {
        const before = last.get(c.equipmentId);
        last.set(c.equipmentId, { equipmentId: c.equipmentId, mode: c.payload.mode, setpoint: c.payload.setpoint === null && before ? before.setpoint : c.payload.setpoint });
      });
      return [...last.values()];
    },

    /** Rule 30 — the hours added by « Prolonger » to the session shown as `key` (« resourceId:moment »); another choice reads none. */
    extraHours: (sessionId, key) => {
      const { extension } = bookOf(sessionId);
      return extension && extension.key === key ? extension.hours : 0;
    },
    extend(sessionId, key) {
      const book = bookOf(sessionId);
      book.extension = { key, hours: (book.extension && book.extension.key === key ? book.extension.hours : 0) + 1 };
      return book.extension.hours;
    },

    dropMany: (sessionIds) => sessionIds.forEach((id) => sessions.delete(Number(id))),
  };
}

module.exports = { SETTLE_MS, createDemoCommands };
