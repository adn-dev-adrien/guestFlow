/**
 * Serving the two web apps of the plugin (specs/guest-app/guest-app.md §4.1, plan step 50), through `ctx.webApp`:
 *   - the guest app « Mon séjour » (`apps/guest` in this folder) on the guest host, at every path but the core's trees — the stay link
 *     `/s/<token>`, the poster `/l/<code>`, `/retrouver`, the Qonto return `/commande/<id>`… all open the app;
 *   - the booklet studio (`apps/studio`) at `/studio` on the admin host, for an admin session only (rule 47).
 *
 * Caching: the hashed bundles under `/assets/` are immutable; `index.html`, the service worker and the manifest are
 * revalidated on every load, so a new version reaches a guest at the next visit. So is every other `.html` page of a
 * build (the studio's `preview.html`): a page cached for a day would keep an old release's preview after an update.
 * Every other path that is not a file is the app's own route: its `index.html`. A build that is not there answers a
 * plain 503 page.
 *
 * Where the builds are: inside the plugin package (`server/assets/<name>`, copied there by
 * scripts/build-plugin-packages.mjs), else this folder's own build (`apps/<name>/dist`) when the plugin runs from its sources.
 */

const fs = require('fs');
const path = require('path');
const sdk = require('../sdk');

const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const ONE_DAY = 'public, max-age=86400';
const REVALIDATED = new Set(['/sw.js', '/manifest.webmanifest']);
const isRevalidated = (decoded) => REVALIDATED.has(decoded) || decoded.endsWith('.html');

/** The build of `name`: the first candidate holding an `index.html`, or null. */
function distDirOf(name, candidates = [
  path.join(__dirname, 'assets', name),
  path.join(__dirname, 'apps', name, 'dist'),
]) {
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || null;
}

/** The guest app's policy: itself only; the Soliomap frame only while « Intégrer dans l'app » is on (rule 15). */
function guestCsp({ frameOrigin = null, imageOrigin = null } = {}) {
  return [
    "default-src 'self'",
    "script-src 'self'",
    // MUI / emotion inject their styles at run time.
    "style-src 'self' 'unsafe-inline'",
    // specs/guest-app/guest-app-local-amenities.md rule 2 — the « Pratique » map's tiles; images only, no script, no connection.
    // specs/guest-app/guest-app-feedback-4-14.md rule 14 — the suggestion card's photo comes from Soliomap's own address.
    `img-src 'self' data: blob: https://tile.openstreetmap.org${imageOrigin ? ` ${imageOrigin}` : ''}`,
    "font-src 'self'",
    // specs/guest-app/guest-app-estate-map.md rule 3 — the estate map's orthophotos (IGN) and elevation tiles, fetched by the map.
    "connect-src 'self' https://data.geopf.fr https://s3.amazonaws.com/elevation-tiles-prod/",
    "manifest-src 'self'",
    "worker-src 'self'",
    `frame-src ${frameOrigin || "'none'"}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * The studio's policy (rule 49): the guest app's, except that the phone preview (`/studio/preview.html`) is a frame of
 * the studio itself — `frame-src` and `frame-ancestors` are this origin, never another.
 */
function studioCsp() {
  return guestCsp().replace("frame-src 'none'", "frame-src 'self'").replace("frame-ancestors 'none'", "frame-ancestors 'self'");
}

/** The Soliomap origin the guest app may frame, or null. */
function soliomapFrameOrigin({ soliomapUrl, soliomapEmbed }) {
  if (!(soliomapEmbed === true || soliomapEmbed === '1' || soliomapEmbed === 1)) return null;
  try {
    const url = new URL(String(soliomapUrl));
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** Rule 14 of guest-app-feedback-4-14 — the Soliomap origin the suggestion's photo is drawn from (whatever the embed switch says), or null. */
function soliomapImageOrigin({ soliomapUrl }) {
  return soliomapFrameOrigin({ soliomapUrl, soliomapEmbed: true });
}

const page = (title, text) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;margin:3rem auto;max-width:28rem;padding:0 1rem;color:#22271F;background:#F5F0E6"><h1 style="font-weight:400">${title}</h1><p>${text}</p></body></html>`;

/**
 * specs/guest-app/guest-app-local-amenities.md rule 2 — the guest app's « Me localiser » needs `geolocation`. The core
 * sets its `Permissions-Policy` (every feature denied) on every response before a web app answers: this one answer
 * re-sends that same value with only `geolocation` opened to the page's own origin, so the core's list stays the single
 * source and the studio and the admin keep the denial.
 */
function allowGeolocation(res) {
  const core = res.getHeader('Permissions-Policy');
  if (typeof core === 'string' && core.includes('geolocation=()')) {
    res.setHeader('Permissions-Policy', core.replace('geolocation=()', 'geolocation=(self)'));
  }
}

/**
 * A handler serving one build. `dir()` → the build directory or null; `base` the path the app lives under ('' or
 * '/studio'); `csp()` the policy of every answer.
 */
function staticApp({ dir, base = '', csp, geolocation = false }) {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    res.set('Content-Security-Policy', csp());
    if (geolocation) allowGeolocation(res);
    res.set('X-Content-Type-Options', 'nosniff');
    const root = dir();
    if (!root) {
      res.set('Cache-Control', 'no-store');
      return res.status(503).type('html').send(page('Application indisponible', 'Cette application n’est pas encore installée sur ce serveur.'));
    }
    let rel = req.path.slice(base.length) || '/';
    if (!rel.startsWith('/')) rel = `/${rel}`;
    let decoded;
    try {
      decoded = decodeURIComponent(rel);
    } catch {
      return res.status(400).end();
    }
    const file = path.resolve(root, `.${decoded}`);
    const inside = file === root || file.startsWith(`${root}${path.sep}`);
    if (inside && decoded !== '/' && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const cache = decoded.startsWith('/assets/') ? IMMUTABLE : (isRevalidated(decoded) ? NO_CACHE : ONE_DAY);
      // `root`: the dot-file check reads the path below the build only, so an install under a hidden folder (a
      // worktree, `~/.local/…`) still serves its files.
      return res.sendFile(path.relative(root, file), { root, headers: { 'Cache-Control': cache }, dotfiles: 'deny' });
    }
    // A missing file is a 404; any other path is a route of the app.
    if (!inside || /\.[a-z0-9]{1,8}$/i.test(decoded)) return res.status(404).type('text').send('Not found');
    return res.sendFile('index.html', { root, headers: { 'Cache-Control': NO_CACHE } });
  };
}

// The core's own re-reading of the session's user (`requireAuth`): a deactivated, deleted or demoted admin, or
// one who must change the password, never keeps the studio on an old session's snapshot.
const coreRevalidate = (req) => sdk.coreModule('requireAuth').revalidate(req);

/**
 * Rule 47 — the studio for an admin session only, its user re-read on each request: no session (or a user gone,
 * deactivated, or held to a password change) → the GuestFlow login, another role → 403.
 */
function adminOnly(handler, { loginPath = '/login', revalidate = coreRevalidate } = {}) {
  return (req, res, next) => {
    const checked = revalidate(req);
    const user = checked.user;
    if (!user) {
      res.set('Cache-Control', 'no-store');
      const login = () => res.redirect(302, `${loginPath}?next=${encodeURIComponent(req.originalUrl || '/studio')}`);
      if (checked.revoke && req.session && typeof req.session.destroy === 'function') return req.session.destroy(login);
      return login();
    }
    const roles = Array.isArray(user.roles) ? user.roles : [user.role];
    if (!roles.includes('admin')) {
      res.set('Cache-Control', 'no-store');
      return res.status(403).type('html').send(page('Accès réservé', 'Le studio du livret est réservé aux administrateurs.'));
    }
    return handler(req, res, next);
  };
}

module.exports = {
  adminOnly, distDirOf, guestCsp, soliomapFrameOrigin, soliomapImageOrigin, staticApp, studioCsp,
};
