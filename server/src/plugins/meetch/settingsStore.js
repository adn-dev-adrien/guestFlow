/**
 * The Meetch settings of the instance, in plugin_settings (specs/plugins/meetch-cancellation-insurance.md rule 2).
 *
 * The controller, the pricing and the subscription pass read `config()` and write `upsert(payload)`. Every key is
 * written through the plugin's own card: the generic plugin-settings endpoint refuses them all.
 */

const KEYS = Object.freeze([
  'environment',
  'apiKey',
  'productionApiBase',
  'productId',
  'productLabel',
  'meetchRatePercent',
  'meetchRateCheckedAt',
  'meetchRateTaxes',
  'commissionPercent',
  'documentsUrl',
]);

const SECRET_KEYS = new Set(['apiKey']);

const DECLARED = KEYS.map((key) => ({
  key,
  secret: SECRET_KEYS.has(key),
  validate: () => 'Réglé depuis Paramètres › Plugins › Meetch.',
}));

const numberOrNull = (raw) => {
  if (raw === '' || raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/** @param {object} deps.settings ctx.settings (get, set) */
function createSettingsStore({ settings }) {
  const str = (key) => String(settings.get(key) || '');

  return {
    // Secret decrypted, internal use only (never over HTTP).
    config() {
      return {
        environment: str('environment') === 'production' ? 'production' : 'preprod',
        apiKey: str('apiKey'),
        productionApiBase: str('productionApiBase'),
        productId: str('productId'),
        productLabel: str('productLabel'),
        ratePercent: numberOrNull(str('meetchRatePercent')),
        rateCheckedAt: str('meetchRateCheckedAt'),
        rateTaxes: numberOrNull(str('meetchRateTaxes')),
        commissionPercent: numberOrNull(str('commissionPercent')),
        documentsUrl: str('documentsUrl'),
      };
    },

    // `{ key: value }` — '' or null clears a key; the secret is encrypted by the settings layer.
    upsert(payload) {
      Object.entries(payload || {}).forEach(([key, value]) => {
        if (!KEYS.includes(key)) throw new Error(`unknown Meetch setting ${key}`);
        settings.set(key, value === null || value === undefined ? '' : String(value));
      });
    },

    isConfigured() {
      const cfg = this.config();
      return Boolean(cfg.apiKey || cfg.productId);
    },
  };
}

module.exports = { KEYS, DECLARED, createSettingsStore };
