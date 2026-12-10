const crypto = require('crypto');

/**
 * Generic guard for a signed connector: a bearer key plus an HMAC over the request, with freshness.
 * Built from a reader of its two secrets and the names of the two headers, so each connector keeps
 * its own secrets (gate keys, accounting receipts…) while sharing one implementation.
 *
 * Two factors, and they do not protect against the same thing:
 *
 *   - **the key** proves the caller is the expected one. It is replayed in full on every call.
 *   - **the signature** covers the method, the path WITH its query, the timestamp and the body byte
 *     for byte. The secret never travels, and because the timestamp is signed a captured call cannot
 *     be replayed later.
 *
 * Fail closed: with either secret missing or empty, everything is refused. Secrets are read from
 * `env` on each call, never cached.
 *
 * Options: { readSecrets, timestampHeader, signatureHeader, now = Date.now, env = process.env }
 * `readSecrets(env) → { key, secret }` names its variables itself (`env.GATE_API_KEY`), so the test isolation sees each one by name.
 */

const FRESHNESS_MS = 2 * 60 * 1000;

function extractKey(req) {
  const auth = req.get('authorization');
  if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  const header = req.get('x-api-key');
  return header ? String(header).trim() : '';
}

function fixedEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * The canonical string — THE contract with every signing counterpart. Changing the order of a field
 * here while the other half keeps its own makes every call fail in production with both test suites
 * green: hence the vectors pinned on both sides.
 */
function canonicalString(method, pathWithQuery, timestamp, body) {
  return [
    String(method).toUpperCase(),
    String(pathWithQuery),
    String(timestamp),
    crypto.createHash('sha256').update(body || '', 'utf8').digest('hex'),
  ].join('\n');
}

function unauthenticated(res) {
  return res.status(401).json({
    error: { code: 'UNAUTHENTICATED', message: "Appel du connecteur refusé." },
  });
}

function buildRequireSignedConnector({
  readSecrets,
  timestampHeader,
  signatureHeader,
  now = () => Date.now(),
  env = process.env,
}) {
  return function requireSignedConnector(req, res, next) {
    const secrets = readSecrets(env);
    const key = String(secrets.key || '').trim();
    const secret = String(secrets.secret || '').trim();
    if (!key || !secret) return unauthenticated(res);

    const provided = extractKey(req);
    if (!provided || !fixedEqual(provided, key)) return unauthenticated(res);

    const timestamp = Number(req.get(timestampHeader));
    if (!Number.isFinite(timestamp) || Math.abs(now() - timestamp) > FRESHNESS_MS) {
      return unauthenticated(res);
    }

    const signature = String(req.get(signatureHeader) || '');
    // `originalUrl` carries the path AND the query, which is exactly what the caller signed: a
    // query altered in flight therefore invalidates the signature.
    const body = req.rawBody ? req.rawBody.toString('utf8') : '';
    const expected = crypto
      .createHmac('sha256', secret)
      .update(canonicalString(req.method, req.originalUrl, timestamp, body))
      .digest('hex');

    if (signature.length !== expected.length || !fixedEqual(signature, expected)) {
      return unauthenticated(res);
    }
    return next();
  };
}

module.exports = { buildRequireSignedConnector, canonicalString };
