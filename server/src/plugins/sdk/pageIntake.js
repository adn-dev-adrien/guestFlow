/**
 * The carrier shared by the plugins whose userscript hands a platform page to GuestFlow
 * (specs/platforms/airbnb-contact-userscript.md §4.1): the secret, the public door
 * that authenticates itself with it, and the routes a support session must not reach.
 *
 * The public door reads nothing and writes nothing before the secret is verified, answers 401 without detail,
 * counts requests before checking the secret, and never logs the page.
 */

const crypto = require('crypto');
const express = require('express');
const { rateLimit } = require('express-rate-limit');

const MAX_PAGE_BYTES = 128 * 1024;
const REQUESTS_PER_MINUTE = 30;

const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();
const secretMatches = (given, expected) => Boolean(given) && Boolean(expected) && crypto.timingSafeEqual(digest(given), digest(expected));

/**
 * `header` names the secret's header; `accept(body)` returns what `handlePage` receives, or null for an incomplete
 * request (400). `handlePage` answers `{ status, message, … }`.
 */
function publicRouter({ secret, header, accept, handlePage, perMinute = REQUESTS_PER_MINUTE, log = () => {} }) {
  const router = express.Router();
  // Counted before the secret is checked, so guessing it is limited too.
  router.use(rateLimit({
    windowMs: 60 * 1000,
    max: perMinute,
    standardHeaders: false,
    legacyHeaders: false,
    message: { status: 'refused', message: 'Trop de demandes, réessayer dans une minute' },
  }));
  router.post('/page', (req, res) => {
    if (!secretMatches(req.get(header), secret())) return res.status(401).json({ error: 'UNAUTHORIZED' });
    if (req.rawBody && req.rawBody.length > MAX_PAGE_BYTES) return res.status(413).json({ status: 'refused', message: 'Page trop volumineuse' });
    const page = accept(req.body || {});
    if (!page) return res.status(400).json({ status: 'refused', message: 'Requête incomplète' });
    try {
      return res.json(handlePage(page));
    } catch (err) {
      log(`intake failed: ${err.message}`);
      return res.status(500).json({ status: 'refused', message: 'Erreur interne de GuestFlow' });
    }
  });
  return router;
}

/** The secret's lifecycle: created by an explicit POST only, rotated on demand. `read` / `write` hit the plugin's `key` setting. */
function secretHandlers({ read, write }) {
  const fresh = () => crypto.randomBytes(24).toString('base64url');
  return {
    createSecret() {
      if (read()) return { ok: true, created: false };
      write(fresh());
      return { ok: true, created: true };
    },
    regenerateSecret: () => write(fresh()),
  };
}

/** The routes that create, hand out or rotate the secret: refused to a support session (hosting-h2-account-security rule 23). */
const secretRoutes = (pluginId) => [
  { method: 'GET', re: new RegExp(`^/${pluginId}/userscript\\.user\\.js$`) },
  { method: '*', re: new RegExp(`^/${pluginId}/secret(/regenerate)?$`) },
];

/** `GET /userscript.user.js`, `POST /secret`, `POST /secret/regenerate` — a GET never creates the secret. */
function secretRouter({ userscript, createSecret, regenerateSecret, router = express.Router() }) {
  router.get('/userscript.user.js', (req, res) => {
    const built = userscript();
    if (!built.ok) return res.status(409).json({ error: built.error });
    return res.type('text/javascript; charset=utf-8').send(built.source);
  });
  router.post('/secret', (req, res) => res.json(createSecret()));
  router.post('/secret/regenerate', (req, res) => { regenerateSecret(); res.json({ ok: true }); });
  return router;
}

module.exports = { publicRouter, secretHandlers, secretRoutes, secretRouter, secretMatches, MAX_PAGE_BYTES, REQUESTS_PER_MINUTE };
