const sdk = require('../sdk');

const { buildRequireSignedConnector, canonicalString } = sdk.middleware.signedConnector;

/**
 * Authentication of the gate-keys connector (specs/guest-app/gate-access-sowel-connector.md §3.4, rules 19-22):
 * the generic signed-connector guard bound to `GATE_API_KEY` / `GATE_SIGNING_SECRET` and the
 * `X-Gate-*` headers. The key is **distinct from `PUBLIC_API_KEY`**: the WordPress site's key has no
 * business reading who sleeps here tonight, nor reporting a gate key.
 */
function buildRequireGateConnector({ now, env } = {}) {
  return buildRequireSignedConnector({
    readSecrets: (env) => ({ key: env.GATE_API_KEY, secret: env.GATE_SIGNING_SECRET }),
    timestampHeader: 'x-gate-timestamp',
    signatureHeader: 'x-gate-signature',
    now,
    env,
  });
}

module.exports = buildRequireGateConnector();
module.exports.buildRequireGateConnector = buildRequireGateConnector;
module.exports.canonicalString = canonicalString;
