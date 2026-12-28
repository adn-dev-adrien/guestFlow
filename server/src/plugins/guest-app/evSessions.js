/**
 * The plug-in session of the garage socket (specs/guest-app/guest-app-ev-charging.md rules 13a-13d): it starts when the `vehicle` reading leaves
 * `disconnected`, ends when it returns to it, and a pause inside it is the same session. GuestFlow keeps the index at its start and tells the staff
 * once, at the first `charging`, while a guest is the payer. Observed on a timer: the house sends a changed reading at most once a minute.
 * A socket that only meters (no `vehicle` reading) has its session read from its power: it starts at the first reading of 500 W or more and ends
 * after 30 minutes in a row under it, as Sowel's own metered charger does.
 */

const { parisTime } = require('./homeView');

const PUSH_CHANNEL = 'ev-charging';
const PUSH_URL = '/?prise-ve=1';
const METERED_END_MS = 30 * 60 * 1000;

/** Rule 13b — the words of the push: the payer's name and lodging. */
const pushOf = ({ guestName, lodgingName }) => ({
  title: 'Recharge VE démarrée',
  body: `Recharge VE démarrée · facturée à ${guestName} · ${lodgingName}`,
  url: PUSH_URL,
});

function createEvSessions({
  charges, socket, stayLabel, push, now = () => new Date(),
}) {
  /** Reads the socket once: opens, closes or pushes. → the session row, or null. */
  function observe() {
    const state = socket();
    if (!state || (state.metered ? state.powerW === null : !state.vehicle)) return charges.session();
    let session = charges.session();
    if (session && session.chargerId !== state.chargerId) {
      charges.endSession();
      session = null;
    }
    if (state.vehicle === 'disconnected') {
      if (session) charges.endSession();
      return null;
    }
    if (state.metered && state.vehicle !== 'charging') {
      if (!session) return null;
      if (!session.idleSince) charges.markIdle(now().toISOString());
      else if (now().getTime() - Date.parse(session.idleSince) >= METERED_END_MS) charges.endSession();
      return charges.session();
    }
    if (session && session.idleSince) charges.markIdle(null);
    if (!session) {
      if (!state.energy) return null;
      charges.startSession({ chargerId: state.chargerId, startedAt: state.vehicleReadAt || now().toISOString(), startIndex: state.energy.index });
      session = charges.session();
    }
    const payer = charges.current();
    if (state.vehicle === 'charging' && payer && !session.pushedAt) {
      charges.markPushed(now().toISOString());
      Promise.resolve().then(() => push(pushOf(stayLabel(payer.reservationId)))).catch(() => {});
    }
    return charges.session();
  }

  /** Rule 13c — the session the operator may take back: there must be a guest payer and a start index to move from. */
  function view() {
    const session = charges.session();
    if (!session) return null;
    return {
      startedAt: session.startedAt,
      startLabel: parisTime(session.startedAt, 'fr'),
      movable: Boolean(charges.current()) && session.startIndex !== null,
    };
  }

  return { observe, view };
}

module.exports = {
  createEvSessions, pushOf, PUSH_CHANNEL, PUSH_URL, METERED_END_MS,
};
