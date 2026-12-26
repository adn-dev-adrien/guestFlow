/**
 * Which quote post-processor is live and ready — the one reading shared by the quote post-processor (`quotePostProcessors.js`) and the pricing engine, which
 * leaves a processor-priced insurance line outside the stay discount (specs/payments/cancellation-insurance.md rule 30). No import of the stays: the engine may read it.
 */
const { registry } = require('../../settings/ports/pluginHost');

// The processor of a live plugin, ready or not. Its mere presence is what offers the insurance (P13).
function declared() {
  const record = registry.all().find((r) => r.quotePostProcessor && registry.isLive(r.id));
  return record ? record.quotePostProcessor : null;
}

// A live plugin other than `id` that declares a processor (Meetch's card warns about it).
function anotherLive(id) {
  return registry.all().some((r) => r.id !== id && r.quotePostProcessor && registry.isLive(r.id));
}

function active() {
  const processor = declared();
  if (!processor) return null;
  try {
    return processor.isReady() ? processor : null;
  } catch {
    return null;
  }
}

// Rule 2 — a live, ready processor prices the insurance: the public label says « calculé pour vos dates ».
function dynamicInsurance() {
  return Boolean(active());
}

module.exports = { declared, anotherLive, active, dynamicInsurance };
