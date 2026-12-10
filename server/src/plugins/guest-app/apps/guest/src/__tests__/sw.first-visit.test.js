// specs/guest-app/guest-app.md rule 117 (loop December 2, guest-app-maps-sw-b1) — what a first visit leaves offline: the shell entries the worker stored itself
// (no Origin header) are found by the page's CORS-mode requests (which carry one) although every response says `Vary: Origin`, and the page's first `/me` and `/lodging`
// reads, handed over by `warm`, are in the data cache; photos and the other `/public/` paths are not.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf8');
const ORIGIN = 'https://sejour.example.test';

/** A fake worker global whose cache honours `Vary: Origin` the way a browser does (unless `ignoreVary`). */
function boot() {
  const stores = new Map();
  const urlOf = (r) => (typeof r === 'string' ? new URL(r, ORIGIN).href : r.url);
  const originOf = (r) => (typeof r === 'string' ? null : (r.origin || null));
  const openStore = (name) => {
    if (!stores.has(name)) stores.set(name, []);
    const entries = stores.get(name);
    return {
      match: async (r, options = {}) => {
        const hit = entries.find((e) => e.url === urlOf(r) && (options.ignoreVary || e.origin === originOf(r)));
        return hit ? hit.response.clone() : undefined;
      },
      put: async (r, res) => { entries.push({ url: urlOf(r), origin: originOf(r), response: res }); },
      keys: async () => entries.map((e) => ({ url: e.url })),
      delete: async () => true,
      add: async (r) => { entries.push({ url: urlOf(r), origin: originOf(r), response: new Response('stored by the worker') }); },
      addAll: async (list) => { list.forEach((r) => entries.push({ url: urlOf(r), origin: null, response: new Response('stored by the worker') })); },
    };
  };
  const caches = {
    open: async (name) => openStore(name),
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (r, options) => {
      for (const name of stores.keys()) { const hit = await openStore(name).match(r, options); if (hit) return hit; }
      return undefined;
    },
  };
  const net = { online: true };
  const fetch = async () => { if (!net.online) throw new TypeError('Failed to fetch'); return new Response('network'); };
  class Request { constructor(url) { this.url = url; this.origin = null; } }
  const listeners = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  };
  vm.runInNewContext(SOURCE, { self, caches, fetch, URL, Response, Request, Promise, JSON, Error, Array });
  const post = async (data) => {
    let work = Promise.resolve();
    listeners.message({ data, waitUntil: (p) => { work = p; } });
    await work;
  };
  /** A page request for `pathname`, CORS mode, carrying the page's Origin like Chromium does for `crossorigin` resources. */
  const dispatch = async (pathname, { origin = ORIGIN } = {}) => {
    let answered = null;
    listeners.fetch({ request: { url: ORIGIN + pathname, method: 'GET', mode: 'cors', origin }, respondWith: (p) => { answered = p; } });
    return answered;
  };
  return { net, post, dispatch, stores, install: () => new Promise((resolve) => listeners.install({ waitUntil: (p) => p.then(resolve) })) };
}

describe('service worker — what the first visit leaves offline (rule 117)', () => {
  let sw;
  beforeEach(() => { sw = boot(); });

  it('the hashed bundle and a font stored by the worker without Origin are found by the page\'s requests that carry one', async () => {
    await sw.install();
    await sw.post({ type: 'warm', urls: [`${ORIGIN}/assets/index-abc.js`, `${ORIGIN}/assets/index-abc.css`] });
    sw.net.online = false;
    for (const asset of ['/assets/index-abc.js', '/assets/index-abc.css', '/fonts/karla-variable.woff2']) {
      const answer = await sw.dispatch(asset);
      expect(answer, asset).toBeTruthy();
      expect(await (await answer).text(), asset).toBe('stored by the worker');
    }
  });

  it('the first /me and /lodging reads the page hands over are in the data cache, photos and the other /public paths are not', async () => {
    await sw.post({
      type: 'warm',
      urls: [`${ORIGIN}/public/v1/guest/me?lang=fr`, `${ORIGIN}/public/v1/guest/lodging`, `${ORIGIN}/public/v1/guest/orders`, `${ORIGIN}/uploads/guest-app/terrasse.jpg`, `${ORIGIN}/assets/index-abc.js`],
    });
    const data = (await sw.stores.get('mon-sejour-v1-data')).map((e) => e.url);
    expect(data).toEqual([`${ORIGIN}/public/v1/guest/me?lang=fr`, `${ORIGIN}/public/v1/guest/lodging`]);
    sw.net.online = false;
    expect(await (await sw.dispatch('/public/v1/guest/me?lang=fr', { origin: null })).text()).toBe('stored by the worker');
    const shell = (await sw.stores.get('mon-sejour-v1-shell')).map((e) => e.url);
    expect(shell).toEqual([`${ORIGIN}/assets/index-abc.js`]);
  });

  it('rule 117: the reads handed over by name are stored in the data cache', async () => {
    const reads = ['/me', '/lodging', '/booklet'].map((p) => `${ORIGIN}/public/v1/guest${p}`);
    await sw.post({ type: 'warm', urls: reads });
    expect((await sw.stores.get('mon-sejour-v1-data')).map((e) => e.url)).toEqual(reads);
  });
});
