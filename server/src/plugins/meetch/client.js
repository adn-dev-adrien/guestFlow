/**
 * Meetch API client (specs/plugins/meetch-cancellation-insurance.md §4.1; OpenAPI https://docs.meetch.io/openapi.yaml).
 *
 * `Authorization: Bearer <key>`, one base URL per environment. Amounts are decimal currency units. Errors come as
 * an HTTP status and `{ "error": { status, message, code } }`; a body that is not JSON is tolerated. Every error
 * carries `status` (504 for a timeout), `code` and `meetchMessage`.
 */

// Below the WordPress plugin's own 8 s give-up, so a quote answers (at the fallback price) before it does.
const DEFAULT_TIMEOUT_MS = 5000;

// The only host the documentation gives; the production host is typed by the operator (Q1).
const PREPROD_BASE = 'https://api.preprod.travel.meetch.io/v1';

function resolveBase({ environment, productionApiBase, env = process.env }) {
  const override = String(env.MEETCH_API_BASE || '').trim().replace(/\/+$/, '');
  if (override) return override;
  if (environment === 'production') return String(productionApiBase || '').trim().replace(/\/+$/, '');
  return PREPROD_BASE;
}

function buildMeetchClient(config = {}) {
  const baseUrl = resolveBase(config);
  const apiKey = String(config.apiKey || '');
  const fetchImpl = config.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(Number(config.timeoutMs)) && Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : DEFAULT_TIMEOUT_MS;

  async function request(method, path, { query, body, context } = {}) {
    const label = context || `${method} ${path}`;
    if (!baseUrl) throw Object.assign(new Error('Adresse de l’API Meetch manquante.'), { status: 400 });
    const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // The budget covers the headers AND the body read.
      const res = await fetchImpl(`${baseUrl}${path}${qs}`, {
        method,
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const text = typeof res.text === 'function' ? await res.text() : '';
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = null; }
      if (!res.ok) {
        const e = (json && typeof json.error === 'object' && json.error) || {};
        const meetchMessage = String(e.message || (json && typeof json.message === 'string' ? json.message : '') || '');
        const err = new Error(`Meetch ${label} failed (HTTP ${res.status})${meetchMessage ? `: ${meetchMessage}` : ''}`);
        err.status = res.status;
        err.code = e.code ?? (json && json.code) ?? null;
        err.meetchMessage = meetchMessage;
        throw err;
      }
      return json || {};
    } catch (err) {
      if (controller.signal.aborted) {
        throw Object.assign(new Error(`Meetch ${label} timed out after ${timeoutMs} ms`), { status: 504, code: 'MEETCH_TIMEOUT' });
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    baseUrl,
    isConfigured() { return Boolean(apiKey && baseUrl); },

    // The products of the account, deleted ones left out.
    async listProducts() {
      const json = await request('GET', '/products', { context: 'list products' });
      return (json.products || []).filter((p) => p && !p.deleted).map((p) => ({
        id: String(p.id),
        title: String(p.title || p.long_title || p.id),
        insurer: String(p.insurance_company || ''),
        policyNumber: String(p.police_contract_number || ''),
      }));
    },

    // The premium Meetch asks for an insured amount.
    async computePricing(productId, amount) {
      const json = await request('GET', `/products/${encodeURIComponent(productId)}/pricing/compute`, {
        query: { amount: String(amount) }, context: 'compute pricing',
      });
      const price = Number(json.price);
      if (json.price === null || json.price === undefined || !Number.isFinite(price) || price < 0) {
        throw Object.assign(new Error(`Meetch compute pricing returned a non-amount: ${json.price}`), { status: 422 });
      }
      return { price, taxes: json.taxes != null && Number.isFinite(Number(json.taxes)) ? Number(json.taxes) : null };
    },

    async createSubscription(body) {
      const json = await request('POST', '/subscriptions', { body, context: 'create subscription' });
      return json.subscription || {};
    },

    // The live subscription already holding this order reference, or null.
    async findByOrderReference(orderReference) {
      const json = await request('GET', '/subscriptions', { query: { order_reference: orderReference, status: 'active,waiting_payment' }, context: 'find subscription' });
      const found = (json.subscriptions || []).filter((s) => s && s.order_reference === orderReference && s.status !== 'archived');
      return found[0] || null;
    },

    async updateSubscription(reference, body) {
      await request('PUT', `/subscriptions/${encodeURIComponent(reference)}`, { body, context: 'update subscription' });
      return { reference };
    },

    // Rule 34 — what is left to refund on a cancelled stay; Meetch keeps the latest.
    async sendRefundableAmount(reference, body) {
      await request('PUT', `/subscriptions/${encodeURIComponent(reference)}/refundable-amount`, { body, context: 'refundable amount' });
      return { reference };
    },

    // Manual « Annuler chez Meetch » — never called automatically.
    async cancelSubscription(reference) {
      await request('DELETE', `/subscriptions/${encodeURIComponent(reference)}`, { context: 'cancel subscription' });
      return { reference };
    },
  };
}

module.exports = { buildMeetchClient, resolveBase, PREPROD_BASE, DEFAULT_TIMEOUT_MS };
