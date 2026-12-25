/**
 * The session of this device (specs/guest-app/guest-app.md rules 1-9, 19, 53): how the app got in (stay link, lodging
 * poster, lookup), what `/me` and `/lodging` say, the language and the day / night register.
 *
 * The stay link is kept on the device and exchanged again whenever the server says the session is dead
 * (401 `SESSION_EXPIRED`): a pre-arrival session thus becomes a stay session by itself at H-3, and a stay
 * that ended falls back to the visitor mode the server opens for that link (rules 4, 9). Without a link that
 * still opens, the lodging poster code opens the visitor mode; without either, the generic « Ce code n'est
 * pas reconnu » screen.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  api, onPluginInactive, onSessionExpired, setLanguage,
} from '../services/api';
import { device } from '../services/device';

// Exported for the studio's phone preview, which renders these screens from the editor's state (rule 49).
export const SessionContext = createContext(null);

// Rule 19 — the language the guest chose on this device is the one every request asks for from the first one on.
setLanguage(device.get('lang') || null);

const prefersDark = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

// specs/guest-app/guest-app-come-to-estate.md rule 6 — the least time between two reads a return to the foreground makes.
export const FOREGROUND_READ_MS = 60 * 1000;

const LINK_KINDS = [['demoToken', 'demo'], ['sessionToken', 'session'], ['stayToken', 'stay'], ['lodgingCode', 'lodging']];

/** `<kind>:<token>` of a link, the form the « opened » marker keeps (come-to-estate rule 19). */
const linkId = (kind, value) => `${kind}:${value}`;

/** A link opened for good: the marker says so, and nothing is left waiting to be exchanged. */
function markOpened(link) {
  device.set('openedLink', link);
  device.set('pendingLink', null);
}

/** The link the device stores, in the order it is exchanged again; null without one. */
function storedLink() {
  const found = LINK_KINDS.find(([name]) => device.get(name));
  return found ? linkId(found[1], device.get(found[0])) : null;
}

/**
 * Come-to-estate rule 19 — a device from before the markers (flag `linkMarkers` absent) opened the link it stores: it is
 * marked once, so its own link reopened offline keeps its cached home. A device with a marker or a pending link keeps them.
 */
function migrateLinkMarkers() {
  if (device.get('linkMarkers')) return;
  const stored = storedLink();
  if (stored && !device.get('openedLink') && !device.get('pendingLink')) device.set('openedLink', stored);
  device.set('linkMarkers', true);
}

/**
 * One exchange of what the device holds: true when a session is open again, false when nothing the device
 * holds opens one any more. Throws the network error when the network alone kept it from opening: the link is
 * kept for the next try.
 */
async function reopenFromDevice() {
  let offline = null;
  // Demo mode rule 3 — the demo link kept on the device is exchanged again like a stay link, so the phone keeps working without a new scan.
  const demoToken = device.get('demoToken');
  if (demoToken) {
    try {
      const opened = await api.openDemo(demoToken);
      device.set('ended', Boolean(opened && opened.ended));
      markOpened(linkId('demo', demoToken));
      return true;
    } catch (err) {
      if (err.code === 'CODE_NOT_FOUND') device.set('demoToken', null);
      else if (err.code === 'NETWORK') offline = err;
      else if (err.code !== 'NO_LODGING') throw err;
    }
  }
  // specs/guest-app/guest-app-bath-session-access.md rule 7 — the link of an outside booking is exchanged again like a stay link.
  const sessionToken = device.get('sessionToken');
  if (sessionToken) {
    try {
      const opened = await api.openSession(sessionToken);
      device.set('ended', Boolean(opened && opened.ended));
      markOpened(linkId('session', sessionToken));
      return true;
    } catch (err) {
      if (err.code === 'CODE_NOT_FOUND') device.set('sessionToken', null);
      else if (err.code === 'NETWORK') offline = err;
      else throw err;
    }
  }
  const stayToken = device.get('stayToken');
  if (stayToken) {
    try {
      const opened = await api.openStay(stayToken);
      device.set('ended', Boolean(opened && opened.ended));
      markOpened(linkId('stay', stayToken));
      return true;
    } catch (err) {
      if (err.code === 'CODE_NOT_FOUND') device.set('stayToken', null);
      else if (err.code === 'NETWORK') offline = err;
      else throw err;
    }
  }
  const lodgingCode = device.get('lodgingCode');
  if (lodgingCode) {
    try {
      await api.openLodging(lodgingCode);
      markOpened(linkId('lodging', lodgingCode));
      return true;
    } catch (err) {
      if (err.code === 'CODE_NOT_FOUND') device.set('lodgingCode', null);
      else if (err.code === 'NETWORK') offline = offline || err;
      else throw err;
    }
  }
  if (offline) throw offline;
  return false;
}

/**
 * Exchange again the one link whose open failed for lack of network (marker `pendingLink`), not the device's priority
 * order: a device may store a stay and a poster at once, and only the one that failed is owed an exchange.
 * True when it opened, false when the server no longer knows it; throws the network error.
 */
async function reopenPending(link) {
  const at = link.indexOf(':');
  const kind = link.slice(0, at);
  const token = link.slice(at + 1);
  const names = { demo: 'demoToken', session: 'sessionToken', stay: 'stayToken', lodging: 'lodgingCode' };
  try {
    if (kind === 'demo') {
      const opened = await api.openDemo(token);
      device.set('ended', Boolean(opened && opened.ended));
    }
    else if (kind === 'session') {
      const opened = await api.openSession(token);
      device.set('ended', Boolean(opened && opened.ended));
    }
    else if (kind === 'stay') {
      const opened = await api.openStay(token);
      device.set('ended', Boolean(opened && opened.ended));
    }
    else {
      await api.openLodging(token);
      device.set('ended', false);
    }
    markOpened(link);
    return true;
  } catch (err) {
    if (err.code !== 'CODE_NOT_FOUND') throw err;
    device.set('pendingLink', null);
    if (device.get(names[kind]) === token) device.set(names[kind], null);
    return false;
  }
}

/** M12 — a device that no longer holds a stay keeps nothing personal offline: the worker drops its data cache. */
function purgeOfflineData() {
  const worker = typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller;
  if (worker) worker.postMessage({ type: 'purge' });
}

export function SessionProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', me: null, lodging: null, error: null });
  const [epoch, setEpoch] = useState(0);
  const [langChoice, setLangChoice] = useState(() => device.get('lang') || null);
  const [nightChoice, setNightChoice] = useState(() => device.get('register') || null);
  const [darkScheme, setDarkScheme] = useState(prefersDark);
  useState(migrateLinkMarkers);
  const reopening = useRef(null);
  const loads = useRef(0);
  const read = useRef(null);
  const lastRead = useRef(0);

  // Rule 4 — every dead session goes back through the stored link once, whoever noticed it first. The session
  // reopened may not be the one shown (the stay ended, was cancelled, its link regenerated): `/me` and `/lodging`
  // are read again, and a device nothing reopens goes to « Ce code n'est pas reconnu ».
  useEffect(() => {
    onSessionExpired(() => {
      if (!reopening.current) {
        reopening.current = reopenFromDevice()
          .then((reopened) => {
            if (!reopened) setState((s) => ({ status: 'unknown', me: null, lodging: null, error: null, unknownLink: s.unknownLink }));
            else if (!loads.current) read.current({ noRetry: true });
            return reopened;
          })
          .finally(() => { reopening.current = null; });
      }
      return reopening.current;
    });
    return () => onSessionExpired(null);
  }, []);

  // Rule 63 — the plugin switched off while the app is open: whichever request learns it, the app is unavailable.
  useEffect(() => {
    onPluginInactive((err) => setState({ status: 'inactive', me: null, lodging: null, error: err }));
    return () => onPluginInactive(null);
  }, []);

  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setDarkScheme(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const load = useCallback(async ({ skipPending, ...options } = {}) => {
    setLanguage(langChoice);
    loads.current += 1;
    lastRead.current = Date.now();
    try {
      // A link whose open failed offline is exchanged first: the cookie still belongs to the other session.
      const pending = skipPending ? null : device.get('pendingLink');
      // A pending link the server no longer knows is dropped: the session the device still holds is read as usual.
      if (pending) await reopenPending(pending);
      const [me, lodging] = await Promise.all([api.me(options), api.lodging(options)]);
      setState({ status: 'ready', me, lodging, error: null });
      return true;
    } catch (err) {
      if (err.code === 'PLUGIN_INACTIVE') setState({ status: 'inactive', me: null, lodging: null, error: err });
      else if (err.status === 401 || err.code === 'CODE_NOT_FOUND') setState((s) => ({ status: 'unknown', me: null, lodging: null, error: err, unknownLink: s.unknownLink }));
      else setState((s) => ({ ...s, status: s.me ? 'ready' : 'error', error: err }));
    } finally {
      loads.current -= 1;
    }
    return false;
  }, [langChoice]);
  read.current = load;

  /**
   * `/s/:token`, `/l/:code` and the lookup: open, remember what opened it, then read the session → `{ opened, error }`.
   * What opened it is kept before the exchange, so a network failure never loses the link; only a code the server
   * does not know is forgotten. A link this device already OPENED (marker `openedLink`, written after a successful exchange), reopened without network, reads the session from the worker's cache
   * and goes home (come-to-estate rule 19); any other link keeps « Réessayer ».
   */
  const enter = useCallback(async (how) => {
    const link = LINK_KINDS.filter(([name]) => how[name]).map(([name, kind]) => linkId(kind, how[name]))[0];
    const held = device.get('openedLink') === link;
    setState((s) => ({ ...s, status: 'loading', error: null }));
    // A device holds a demo link or a stay, never both: the one opened last is the one the session exchanges again.
    if (how.demoToken) {
      device.set('demoToken', how.demoToken);
      device.set('stayToken', null);
      device.set('sessionToken', null);
      device.set('lodgingCode', null);
    } else {
      device.set('demoToken', null);
    }
    if (how.sessionToken) {
      device.set('sessionToken', how.sessionToken);
      device.set('stayToken', null);
      device.set('lodgingCode', null);
    } else if (how.stayToken || how.lodgingCode) {
      device.set('sessionToken', null);
    }
    if (how.stayToken) device.set('stayToken', how.stayToken);
    if (how.lodgingCode) device.set('lodgingCode', how.lodgingCode);
    try {
      if (how.demoToken) {
        const opened = await api.openDemo(how.demoToken);
        device.set('ended', Boolean(opened && opened.ended));
      } else if (how.sessionToken) {
        const opened = await api.openSession(how.sessionToken);
        device.set('ended', Boolean(opened && opened.ended));
      } else if (how.stayToken) {
        const opened = await api.openStay(how.stayToken);
        device.set('ended', Boolean(opened && opened.ended));
      } else if (how.lodgingCode) {
        await api.openLodging(how.lodgingCode);
        device.set('ended', false);
      }
      if (link) markOpened(link);
    } catch (err) {
      if (err.code === 'NETWORK' && held) {
        // The guest's last choice is the held link, as it is online (markOpened clears the marker): nothing stays owed to an older pending link.
        device.set('pendingLink', null);
        if (await load({ skipPending: true })) return { opened: true, error: null };
      }
      if (err.code === 'NETWORK' && link) device.set('pendingLink', link);
      if (err.code === 'PLUGIN_INACTIVE' || err.code === 'NO_LODGING') {
        setState({ status: 'inactive', me: null, lodging: null, error: err });
      } else if (err.code === 'CODE_NOT_FOUND') {
        if (how.demoToken && device.get('demoToken') === how.demoToken) device.set('demoToken', null);
        if (how.sessionToken && device.get('sessionToken') === how.sessionToken) device.set('sessionToken', null);
        if (how.stayToken && device.get('stayToken') === how.stayToken) device.set('stayToken', null);
        if (how.lodgingCode && device.get('lodgingCode') === how.lodgingCode) device.set('lodgingCode', null);
        setState({ status: 'unknown', me: null, lodging: null, error: err, unknownLink: how.stayToken ? 'stay' : null });
      } else {
        setState({ status: 'error', me: null, lodging: null, error: err });
      }
      return { opened: false, error: err };
    }
    await load();
    return { opened: true, error: null };
  }, [load]);

  /** After a successful lookup the server holds the session; the app only reads it. */
  const afterLookup = useCallback(async () => {
    // Like a stay link or a poster, a lookup replaces the demo link on this device: a real guest is never sent back to the demo.
    device.set('demoToken', null);
    // The lookup's session is none of the stored links (rule 19): the marker equals no link, a stored link must be exchanged online to be held again.
    device.set('pendingLink', null);
    device.set('openedLink', 'lookup');
    device.set('linkMarkers', true);
    await load();
  }, [load]);

  /**
   * Demo mode rule 7 — the demo bar's choice: the server switches the session's lodging and moment, then everything the screens read is read
   * again for it (the screens remount on `epoch`); `onSwitched` lets the cart empty itself.
   */
  const switchDemo = useCallback(async (choice) => {
    await api.switchDemo(choice);
    await load();
    setEpoch((n) => n + 1);
  }, [load]);

  useEffect(() => {
    const { pathname } = window.location;
    if (pathname.startsWith('/s/') || pathname.startsWith('/l/') || pathname.startsWith('/d/') || pathname.startsWith('/b/')) return;
    load();
  }, [load]);

  // Rule 4 — at H-3 the pre-arrival session ends on the server: read again then, the link reopens the stay. Rule 9a of
  // specs/guest-app/guest-app-feedback-4-14.md — the same read at the nearest opening of a locked tile (Domotique opens before the window does).
  const me = state.me;
  const openings = [me && me.opensAt, ...((me && me.tiles) || []).filter((tile) => tile.locked).map((tile) => tile.opensAt)].filter(Boolean).sort().join(',');
  useEffect(() => {
    const waits = openings.split(',').filter(Boolean).map((at) => Date.parse(at) - Date.now() + 2000).filter((wait) => wait > 0 && wait <= 24 * 3600 * 1000);
    if (!waits.length) return undefined;
    const timer = setTimeout(load, Math.min(...waits));
    return () => clearTimeout(timer);
  }, [openings, load]);

  // specs/guest-app/guest-app-come-to-estate.md rule 6 — an installed app resumed from memory reads its session again: the cards of the
  // home come and go with the hour.
  const opened = state.status === 'ready' && Boolean(state.me);
  useEffect(() => {
    if (!opened) return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !loads.current && Date.now() - lastRead.current >= FOREGROUND_READ_MS) load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [opened, load]);

  const anonymous = state.status === 'unknown' || Boolean(state.me && state.me.mode === 'visitor');
  useEffect(() => { if (anonymous) purgeOfflineData(); }, [anonymous]);

  const lang = langChoice || (state.me && state.me.language) || 'fr';
  // §6.1 — the night register: the guest's choice, else the device's dark scheme or the server's night.
  const night = nightChoice ? nightChoice === 'night' : (darkScheme || Boolean(state.me && state.me.isNight));

  // The API asks for the new language before any page re-reads its data (audit R36-C-L1): a child's effect runs before
  // this provider's, and read the orders and the booklet again in the old one.
  const chooseLang = useCallback((next) => {
    device.set('lang', next);
    setLanguage(next);
    setLangChoice(next);
  }, []);
  const toggleNight = useCallback(() => {
    const next = night ? 'day' : 'night';
    device.set('register', next);
    setNightChoice(next);
  }, [night]);

  const value = useMemo(() => ({
    ...state, lang, night, epoch, chooseLang, toggleNight, reload: () => load(), enter, afterLookup, switchDemo,
  }), [state, lang, night, epoch, chooseLang, toggleNight, load, enter, afterLookup, switchDemo]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

/** The modules the session shows, by key (rule 11bis): `has('shop')`. */
export function useModules() {
  const { lodging, me } = useSession() || {};
  const keys = new Set([
    ...((lodging && lodging.modules) || []).map((m) => m.key),
    // A locked tile (specs/guest-app/guest-app-feedback-4-14.md rule 6) is drawn but its module is not usable yet: no route, no tab.
    ...((me && me.tiles) || []).filter((m) => !m.locked).map((m) => m.key),
  ]);
  return { has: (key) => keys.has(key), keys };
}

export { reopenFromDevice };
