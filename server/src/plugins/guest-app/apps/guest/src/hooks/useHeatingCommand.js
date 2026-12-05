/**
 * A guest's orders to one room's heating (specs/guest-app/guest-app-heating-control.md rules 6, 9). Like the lights,
 * the order is followed every second until the house answers: done → the page is read again (the server shows the
 * house's state) ; refused or expired → the previous state stays and the reason is said for a few seconds.
 *
 * `{ pending, wantOn, done, failed, error, setOn(on), setSetpoint(value) }` — `pending` is `'switch'` or `'setpoint'` while
 * an order travels (`wantOn` is what the switch shows meanwhile), `done` the kind that just succeeded, `failed` the kind
 * that was refused and `error` its reason (empty: the house did not answer in time).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { POLL_LIMIT, POLL_MS, MESSAGE_MS } from './useLightSwitch';

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const IDLE = { pending: null, wantOn: null, done: null, failed: null, error: null };

export function useHeatingCommand({ roomId, onSettled }) {
  const [state, setState] = useState(IDLE);
  const alive = useRef(true);
  const errorTimer = useRef(null);
  // Set on every mount: React's development double mount runs the cleanup once before the real mount.
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; clearTimeout(errorTimer.current); };
  }, []);

  const put = (next) => { if (alive.current) setState(next); };
  const fail = (kind, message) => {
    put({ ...IDLE, failed: kind, error: message || '' });
    clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => put(IDLE), MESSAGE_MS);
  };

  const run = useCallback(async (kind, body, wantOn) => {
    clearTimeout(errorTimer.current);
    put({ ...IDLE, pending: kind, wantOn });
    let command;
    try {
      command = await api.switchHeating(roomId, body);
    } catch (error) {
      fail(kind, error.message);
      return;
    }
    for (let i = 0; i < POLL_LIMIT && alive.current; i += 1) {
      if (command.state === 'done') {
        await onSettled();
        put({ ...IDLE, done: kind });
        return;
      }
      if (command.state === 'refused' || command.state === 'expired') {
        fail(kind, command.message);
        return;
      }
      await wait(POLL_MS);
      try {
        command = await api.homeCommand(command.id);
      } catch (error) {
        if (error.code !== 'NETWORK') { fail(kind, error.message); return; }
      }
    }
    fail(kind, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, onSettled]);

  return {
    ...state,
    setOn: useCallback((on) => run('switch', { on }, on), [run]),
    setSetpoint: useCallback((setpoint) => run('setpoint', { setpoint }, null), [run]),
  };
}
