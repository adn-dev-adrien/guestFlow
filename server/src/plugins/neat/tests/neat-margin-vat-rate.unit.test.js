// specs/payments/cancellation-insurance.md rule 36 (loop dec3 insurance-8) — the « TVA de la marge » setting of the Neat plugin: 20 % until set, validated at the boundary,
// and sent to the core with Neat's own premium so the line is cut in two for the VAT.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createSettingsStore } = require('../settingsStore');
const { createInsuranceProcessor } = require('../pricing');

const CONTRACT_FIELDS = [{ id: 'f-nights', title: 'Nuits', name: 'nights', type: 'number', required: true, options: [] }];
const BASE = {
  environment: 'staging', clientId: 'id', clientSecret: 'secret', salesChannelId: 'ch', contractId: 'c-1', paymentMethodId: 'pm',
  fieldMappingJson: JSON.stringify({ 'f-nights': { source: 'nights' } }), contractFieldsJson: JSON.stringify(CONTRACT_FIELDS), marginPercent: 30,
};

test('rule 36 — the margin VAT rate is 20 % until the operator sets another', () => {
  const map = new Map();
  const store = createSettingsStore({ settings: { get: (k) => map.get(k) || '', set: (k, v) => map.set(k, v) } });
  assert.equal(store.neatConfig().marginVatRate, 20);
  store.upsert({ neatMarginVatRate: 5.5 });
  assert.equal(store.neatConfig().marginVatRate, 5.5);
  assert.throws(() => store.upsert({ neatMarginVat: 1 }), /unknown Neat setting/);
});

test('rule 36 — the processor sends Neat\'s premium and the margin VAT rate with the price', () => {
  const premium = 17.5;
  const processor = createInsuranceProcessor({
    settings: { neatConfig: () => ({ ...BASE, marginVatRate: 10 }) },
    cacheModel: () => ({ getCachedPremium: () => ({ premium, fetchedAt: new Date().toISOString() }) }),
    buildClient: () => ({}),
  });
  assert.deepEqual(processor.priceSync({ nights: 3 }), {
    cancellationInsurancePrice: 23, cancellationInsurancePremium: 17.5, cancellationInsuranceMarginVatRate: 10,
  });
});
