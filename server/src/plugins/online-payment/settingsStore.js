/**
 * The Qonto settings of the instance, in plugin_settings (specs/plugins/plugins-phase-3a-online-payment.md
 * rule 13).
 *
 * The Qonto module (server/src/utils/qonto/*) and the control plane speak to their settings through one set of method
 * names — `qontoTokens`, `storeQontoTokens`, `qontoCredentials`… — that GuestFlow's `settingsModel`
 * used to implement over `app_settings`. This store implements the same names over the plugin's own
 * settings, so the module is unchanged and the console keeps passing its own store.
 *
 * The keys are the old column names: the copy migration moves each value as it is stored, the five
 * secrets included (same AES-256-GCM key as `app_settings`).
 */

const sdk = require('../sdk');
const { DEFAULT_RATE_PERCENT, DEFAULT_HOLD_DAYS, rateMessage, holdMessage, sinceMessage } = require('./reconciliation/molliePaymentSplits');
const { tokenMessage } = require('./mollieConnection');

const KEYS = Object.freeze([
  'qontoAccessTokenEncrypted',
  'qontoRefreshTokenEncrypted',
  'qontoTokenExpiresAt',
  'qontoConnectionId',
  'qontoConnectionStatus',
  'qontoConnectedAt',
  'qontoEnvironment',
  'qontoClientId',
  'qontoClientSecretEncrypted',
  'qontoStagingTokenEncrypted',
  'qontoWebhookSecretEncrypted',
  'qontoLastCheckAt',
  'qontoLastSuccessAt',
  'qontoLastErrorAt',
  'qontoLastErrorCode',
  'qontoLastErrorMessage',
  'qontoLastErrorOrigin',
  'qontoWebhookSubscriptionId',
  'qontoWebhookCallbackUrl',
  'qontoOrganizationSlug',
]);

const SECRET_KEYS = new Set([
  'qontoAccessTokenEncrypted',
  'qontoRefreshTokenEncrypted',
  'qontoClientSecretEncrypted',
  'qontoStagingTokenEncrypted',
  'qontoWebhookSecretEncrypted',
]);

// What `ctx.settings.declare` receives. The generic /api/plugins/online-payment/settings refuses every
// write: these values are set by the OAuth flow and the Paiements page, never typed by key.
const DECLARED = KEYS.map((key) => ({
  key,
  secret: SECRET_KEYS.has(key),
  validate: () => 'Réglé depuis Paramètres › Paiements en ligne.',
}));

// The bank reconciliation's own settings (specs/accounting/qonto-bank-reconciliation.md rules 23, 5–7). The last
// three are written by the reader only; the rest are typed on the settings card. `settings` is ctx.settings:
// the start date is an entered date, held to the window unless it is the one stored (rule 48).
const reconciliationDeclared = (settings) => [
  { key: 'reconciliationBankAccountId', validate: (v) => (String(v).length > 120 ? 'Compte invalide.' : null) },
  {
    key: 'reconciliationStartDate',
    validate: (v) => {
      const value = String(v ?? '').trim();
      if (value === '') return null;
      return sdk.coreModule('stayDates').entryDateMessage(value, {
        stored: settings.get('reconciliationStartDate') || undefined,
        invalidMessage: 'Date de mise en service invalide.',
      });
    },
  },
  {
    key: 'reconciliationPlatformPatterns',
    validate: (v) => {
      if (v === '') return null;
      try {
        const parsed = JSON.parse(v);
        const ok = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          && Object.values(parsed).every((list) => Array.isArray(list) && list.every((p) => typeof p === 'string' && p.length <= 80));
        return ok ? null : 'Motifs de reconnaissance invalides.';
      } catch { return 'Motifs de reconnaissance invalides.'; }
    },
  },
  {
    key: 'reconciliationAcquiringFee',
    validate: (v) => {
      if (v === '') return null;
      try {
        const f = JSON.parse(v);
        return Number.isFinite(Number(f.percent)) && Number(f.percent) >= 0 && Number(f.percent) < 20
          && Number.isInteger(Number(f.fixedCents)) && Number(f.fixedCents) >= 0 && Number(f.fixedCents) < 500
          ? null : 'Frais du prestataire invalides.';
      } catch { return 'Frais du prestataire invalides.'; }
    },
  },
  { key: 'reconciliationCardFeePercent', validate: (v) => (v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) < 20) ? null : 'Frais de carte invalides.') },
  { key: 'reconciliationAutoConfirm', validate: (v) => (['', '0', '1'].includes(String(v)) ? null : 'Réglage invalide.') },
  { key: 'reconciliationAutoConfirmed', validate: () => 'Réglé par la lecture du compte.' },
  { key: 'reconciliationLastReadAt', validate: () => 'Réglé par la lecture du compte.' },
  { key: 'reconciliationFullReadAt', validate: () => 'Réglé par la lecture du compte.' },
  { key: 'reconciliationLastError', validate: () => 'Réglé par la lecture du compte.' },
];

// The Mollie reserve and the optional Mollie account (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 2-3,
// 14-15). The refusals are the server's word: a refused value keeps the stored one. The token is a secret (encrypted at
// rest, read back only as `mollieAccessTokenSet`); the last two are written by the reader only.
const STATEMENTS_FUTURE_MESSAGE = 'La date ne peut pas être dans le futur.';
const STATEMENTS_TOO_OLD_MESSAGE = 'La date ne peut pas remonter à plus de 2 ans.';
// specs/accounting/mollie-settlement-receipts.md rules 3 and 13 — empty = off; else a real day, never in the future, never over 2 years back.
function statementsSinceMessage(value) {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== text) return 'La date doit être un jour valide.';
  const today = sdk.coreModule('reservationHelpers').getTodayIsoDate();
  if (text > today) return STATEMENTS_FUTURE_MESSAGE;
  const oldest = new Date(`${today}T00:00:00Z`);
  oldest.setUTCFullYear(oldest.getUTCFullYear() - 2);
  return text < oldest.toISOString().slice(0, 10) ? STATEMENTS_TOO_OLD_MESSAGE : null;
}

const mollieDeclared = () => [
  { key: 'mollieReservePercent', default: String(DEFAULT_RATE_PERCENT), validate: rateMessage },
  { key: 'mollieReserveHoldDays', default: String(DEFAULT_HOLD_DAYS), validate: holdMessage },
  { key: 'mollieReserveSince', validate: (v) => sinceMessage(v, sdk.coreModule('reservationHelpers').getTodayIsoDate()) },
  { key: 'mollieCardOnSiteSince', validate: (v) => sinceMessage(v, sdk.coreModule('reservationHelpers').getTodayIsoDate()) },
  { key: 'mollieStatementsSince', validate: statementsSinceMessage },
  { key: 'mollieAccessToken', secret: true, validate: tokenMessage },
  { key: 'mollieProfileId', validate: (v) => (v == null || String(v).trim() === '' || /^pfl_[A-Za-z0-9]{1,40}$/.test(String(v).trim()) ? null : 'Identifiant de profil Mollie invalide (pfl_…).') },
  { key: 'mollieLastRead', validate: () => 'Réglé par la lecture du compte.' },
  { key: 'mollieLastError', validate: () => 'Réglé par la lecture du compte.' },
  { key: 'mollieBalance', validate: () => 'Réglé par la lecture du compte.' },
];

/**
 * @param {object} deps
 * @param {object} deps.settings   ctx.settings (get, set, raw)
 * @param {() => object} deps.core the core settingsModel (publicUrl, publicSiteOrigin)
 */
function createSettingsStore({ settings, core }) {
  const str = (key) => String(settings.get(key) || '').trim();
  const put = (key, value) => settings.set(key, value == null ? '' : String(value));
  const putIfDefined = (key, value, transform = (v) => String(v).trim()) => {
    if (value === undefined) return;
    put(key, value == null ? '' : transform(value));
  };

  return {
    storeQontoTokens({ accessToken, refreshToken, expiresAt }) {
      if (!refreshToken) put('qontoOrganizationSlug', '');
      put('qontoAccessTokenEncrypted', accessToken);
      put('qontoRefreshTokenEncrypted', refreshToken);
      put('qontoTokenExpiresAt', expiresAt);
      put('qontoConnectedAt', new Date().toISOString());
    },

    qontoTokens() {
      return {
        accessToken: str('qontoAccessTokenEncrypted'),
        refreshToken: str('qontoRefreshTokenEncrypted'),
        expiresAt: str('qontoTokenExpiresAt') || null,
      };
    },

    qontoCredentials() {
      return {
        environment: str('qontoEnvironment'),
        clientId: str('qontoClientId'),
        clientSecret: str('qontoClientSecretEncrypted'),
        stagingToken: str('qontoStagingTokenEncrypted'),
        webhookSecret: str('qontoWebhookSecretEncrypted'),
        // Core since rule 15: the return page of a public payment.
        publicSiteOrigin: core().publicSiteOrigin(),
        redirectUri: '',
      };
    },

    qontoSecretsPresence() {
      return {
        clientSecret: Boolean(settings.raw('qontoClientSecretEncrypted')),
        stagingToken: Boolean(settings.raw('qontoStagingTokenEncrypted')),
        webhookSecret: Boolean(settings.raw('qontoWebhookSecretEncrypted')),
      };
    },

    // `undefined` keeps, '' erases, values are trimmed (specs/settings/qonto-settings-in-app.md rule 8). The
    // public site origin is not written here any more: it is a core setting (rule 15).
    storeQontoCredentials({ environment, clientId, clientSecret, stagingToken, webhookSecret } = {}) {
      putIfDefined('qontoEnvironment', environment, (v) => (String(v).trim().toLowerCase() === 'production' ? 'production' : 'sandbox'));
      putIfDefined('qontoClientId', clientId);
      putIfDefined('qontoClientSecretEncrypted', clientSecret);
      putIfDefined('qontoStagingTokenEncrypted', stagingToken);
      putIfDefined('qontoWebhookSecretEncrypted', webhookSecret);
    },

    qontoWebhookSubscription() {
      return { id: str('qontoWebhookSubscriptionId'), callbackUrl: str('qontoWebhookCallbackUrl') };
    },

    storeQontoWebhookSubscription({ id, callbackUrl } = {}) {
      putIfDefined('qontoWebhookSubscriptionId', id);
      putIfDefined('qontoWebhookCallbackUrl', callbackUrl);
    },

    recordQontoHealth({ lastCheckAt, lastSuccessAt, lastErrorAt, lastErrorCode, lastErrorMessage, lastErrorOrigin } = {}) {
      const keep = (v) => String(v);
      putIfDefined('qontoLastCheckAt', lastCheckAt, keep);
      putIfDefined('qontoLastSuccessAt', lastSuccessAt, keep);
      putIfDefined('qontoLastErrorAt', lastErrorAt, keep);
      putIfDefined('qontoLastErrorCode', lastErrorCode, keep);
      putIfDefined('qontoLastErrorMessage', lastErrorMessage, keep);
      putIfDefined('qontoLastErrorOrigin', lastErrorOrigin, keep);
    },

    // `lastError` is null once a success came after it (specs/settings/qonto-settings-in-app.md rule 13).
    qontoHealth() {
      const errorAt = str('qontoLastErrorAt');
      const successAt = str('qontoLastSuccessAt');
      const stale = Boolean(errorAt && successAt && Date.parse(successAt) >= Date.parse(errorAt));
      return {
        lastCheckAt: str('qontoLastCheckAt') || null,
        lastSuccessAt: successAt || null,
        lastError: errorAt && !stale
          ? { at: errorAt, code: str('qontoLastErrorCode'), message: str('qontoLastErrorMessage'), origin: str('qontoLastErrorOrigin') }
          : null,
      };
    },

    // specs/accounting/qonto-online-payouts.md rule 15 — the web slug of the connected organization, read once from Qonto; a new connection forgets it.
    organizationSlug() {
      return str('qontoOrganizationSlug');
    },

    storeOrganizationSlug(slug) {
      put('qontoOrganizationSlug', slug);
    },

    storeQontoConnection({ connectionId, status }) {
      if (connectionId !== undefined && String(connectionId ?? '') !== str('qontoConnectionId')) put('qontoOrganizationSlug', '');
      putIfDefined('qontoConnectionId', connectionId, (v) => String(v));
      putIfDefined('qontoConnectionStatus', status, (v) => String(v));
    },

    qontoConnectionInfo() {
      return {
        connected: Boolean(settings.raw('qontoRefreshTokenEncrypted')),
        connectionId: str('qontoConnectionId'),
        connectionStatus: str('qontoConnectionStatus') || 'not_connected',
        connectedAt: str('qontoConnectedAt') || null,
      };
    },

    qontoConnected() {
      return Boolean(settings.raw('qontoRefreshTokenEncrypted'));
    },

    // GuestFlow's own public URL: the OAuth redirect and the provider onboarding return.
    publicUrl() {
      return core().publicUrl();
    },
  };
}

// The store of the running instance, bound when the plugin registers. The Qonto modules fall back on
// it when no store is passed — the control plane always passes its own.
let bound = null;
const bind = (store) => { bound = store; };
const current = () => {
  if (!bound) throw new Error('[online-payment] settings store used before the plugin registered');
  return bound;
};

module.exports = { KEYS, SECRET_KEYS, DECLARED, reconciliationDeclared, mollieDeclared, createSettingsStore, bind, current };
