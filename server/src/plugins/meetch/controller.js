/**
 * Meetch controller (specs/plugins/meetch-cancellation-insurance.md §3-4): the settings card, the connection test,
 * the product choice (which measures Meetch's rate), the subscription pass, the fiche actions and the fiche block.
 * A DI factory (`createMeetchController`) backs the unit tests; the plugin's `index.js` binds it to `ctx.db`.
 */

const sdk = require('../sdk');
const { buildMeetchClient, resolveBase } = require('./client');
const { runMeetchSubscriptionPass, buildStaySnapshot } = require('./subscriptionRunner');
const { round2, commissionExample, pricingReady, connectionReady } = require('./pricing');
const { createFunding } = require('./funding');
const { refundableOf } = require('./refundable');
const { createCommissions } = require('./commissions');

// What the fiche says of a failed job: Meetch's own text is English, so it follows a French lead (rule 16).
function failureMessage(job) {
  if (job.errorKind === 'data') return job.lastError || null;
  if (job.errorKind === 'transient') return 'Meetch ne répond pas. Nouvelle tentative automatique.';
  return job.lastError ? `Refus de Meetch : ${job.lastError}` : 'Refus de Meetch.';
}

const hasNoAddress = (client) => !String(client.street || client.address || '').trim() || !String(client.postalCode || '').trim() || !String(client.city || '').trim();

const isDirectChannel = (platform) => sdk.coreModule('platformNameFormat').isDirectChannel(platform);

const EMPTY_CFG = {
  environment: 'preprod', apiKey: '', productionApiBase: '', productId: '', productLabel: '',
  ratePercent: null, rateCheckedAt: '', rateTaxes: null, commissionPercent: null, documentsUrl: '',
};

const REFERENCE_AMOUNT = 1000;
const MAX_URL_LENGTH = 500;

const cleanUrl = (raw) => String(raw).trim().replace(/\/+$/, '');
const isHttpsUrl = (value) => {
  try { return new URL(value).protocol === 'https:' && value.length <= MAX_URL_LENGTH; } catch { return false; }
};

function createMeetchController({
  db,
  settingsModel,
  model,
  buildClient = buildMeetchClient,
  pushService = null,
  now = () => new Date(),
  logger = console,
  // Wired to the plugin state by the plugin; a factory built by a test runs its passes.
  pluginActive = () => true,
  // Outlives the controller: a purge rebuilds it while a pass may still be running.
  passLock = { held: false },
  // Another insurance plugin already declared the quote processor: Meetch does not price.
  otherInsurancePlugin = () => false,
  // Tests replace the bank reading (rule 38).
  statesOf = undefined,
} = {}) {
  const currentConfig = () => (settingsModel && typeof settingsModel.config === 'function' ? settingsModel.config() : EMPTY_CFG);
  const clientFor = (cfg) => buildClient({ environment: cfg.environment, apiKey: cfg.apiKey, productionApiBase: cfg.productionApiBase });

  const settingsView = () => {
    const cfg = currentConfig();
    return {
      environment: cfg.environment,
      hasApiKey: Boolean(cfg.apiKey),
      productionApiBase: cfg.productionApiBase,
      productId: cfg.productId,
      productLabel: cfg.productLabel,
      meetchRatePercent: cfg.ratePercent,
      meetchRateCheckedAt: cfg.rateCheckedAt || null,
      commissionPercent: cfg.commissionPercent,
      example: commissionExample(cfg),
      documentsUrl: cfg.documentsUrl,
      ready: pricingReady(cfg),
      otherInsurancePlugin: Boolean(otherInsurancePlugin()),
      counters: model && typeof model.counters === 'function' ? model.counters(cfg.environment) : { pending: 0, failed: 0, active: 0, cancelled: 0 },
    };
  };

  const invalid = (res, field, message) => res.status(422).json({ code: 'VALIDATION_FAILED', field, error: message });

  // Rule 5: Meetch's rate measured on a reference amount, never typed.
  async function measureRate(client, productId) {
    const { price, taxes } = await client.computePricing(productId, REFERENCE_AMOUNT);
    return { meetchRatePercent: round2((price / REFERENCE_AMOUNT) * 100), meetchRateTaxes: taxes, meetchRateCheckedAt: now().toISOString() };
  }

  async function runPass(reason) {
    if (!pluginActive()) return { skipped: 'plugin-inactive' };
    if (passLock.held) return { skipped: 'in-progress' };
    passLock.held = true;
    try {
      return await runMeetchSubscriptionPass({ db, settingsModel, model, buildClient, pushService, statesOf, now, logger }, reason);
    } finally {
      passLock.held = false;
    }
  }

  // A stay that has started is a locked fiche: the actions are refused (rule 21).
  const isLocked = (reservation) => String(reservation.startDate) <= now().toISOString().slice(0, 10);

  return {
    runPass,

    // Fire-and-forget kick from the reservation events — must never surface on a request path.
    kickPass(reason) {
      runPass(reason).catch((err) => logger.error(`[meetch] kicked pass failed: ${err.message}`));
    },

    // GET /api/meetch/settings — never the key.
    getSettings(req, res) {
      res.json(settingsView());
    },

    // PUT /api/meetch/settings
    updateSettings(req, res) {
      const body = req.body || {};
      const payload = {};
      const cfg = currentConfig();
      if (body.environment !== undefined) {
        if (body.environment !== 'production' && body.environment !== 'preprod') return invalid(res, 'environment', 'Environnement invalide.');
        payload.environment = body.environment;
      }
      if (body.apiKey !== undefined) {
        if (typeof body.apiKey !== 'string' || body.apiKey.trim().length > 256) return invalid(res, 'apiKey', 'Clé API invalide.');
        payload.apiKey = body.apiKey.trim();
      }
      if (body.productionApiBase !== undefined) {
        if (typeof body.productionApiBase !== 'string') return invalid(res, 'productionApiBase', 'Adresse invalide.');
        const base = cleanUrl(body.productionApiBase);
        if (base && !isHttpsUrl(base)) return invalid(res, 'productionApiBase', 'Adresse en https:// attendue.');
        payload.productionApiBase = base;
      }
      if (body.documentsUrl !== undefined) {
        if (typeof body.documentsUrl !== 'string') return invalid(res, 'documentsUrl', 'Lien invalide.');
        const url = body.documentsUrl.trim();
        if (url && !isHttpsUrl(url)) return invalid(res, 'documentsUrl', 'Lien en https:// attendu.');
        payload.documentsUrl = url;
      }
      if (body.commissionPercent !== undefined) {
        const raw = body.commissionPercent;
        if (raw === null || raw === '') {
          payload.commissionPercent = null;
        } else {
          // A French comma is accepted: normalised here, at the trust boundary.
          const n = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw.trim().replace(',', '.')) : NaN);
          if (!Number.isFinite(n) || n < 0 || n > 100 || round2(n) !== n) return invalid(res, 'commissionPercent', 'Pourcentage entre 0 et 100, deux décimales au plus.');
          payload.commissionPercent = n;
        }
      }
      const envName = payload.environment || cfg.environment;
      const base = payload.productionApiBase !== undefined ? payload.productionApiBase : cfg.productionApiBase;
      if (envName === 'production' && !base && !process.env.MEETCH_API_BASE) {
        return invalid(res, 'productionApiBase', 'Adresse de l’API de production requise.');
      }
      // Another account, environment or address: the chosen product and its measured rate no longer apply.
      const connectionChanged = (payload.environment !== undefined && payload.environment !== cfg.environment)
        || (payload.apiKey !== undefined && payload.apiKey !== cfg.apiKey)
        || (payload.productionApiBase !== undefined && payload.productionApiBase !== cfg.productionApiBase);
      if (connectionChanged) Object.assign(payload, { productId: '', productLabel: '', meetchRatePercent: '', meetchRateTaxes: '', meetchRateCheckedAt: '' });
      settingsModel.upsert(payload);
      return res.json(settingsView());
    },

    // POST /api/meetch/test-connection — typed values win over stored ones.
    async testConnection(req, res) {
      const body = req.body || {};
      const stored = currentConfig();
      const refuse = (field, message) => res.status(422).json({ ok: false, code: 'VALIDATION_FAILED', field, message });
      const environment = body.environment === 'production' || body.environment === 'preprod' ? body.environment : stored.environment;
      let productionApiBase = stored.productionApiBase;
      if (typeof body.productionApiBase === 'string') {
        productionApiBase = cleanUrl(body.productionApiBase);
        if (productionApiBase && !isHttpsUrl(productionApiBase)) return refuse('productionApiBase', 'Adresse en https:// attendue.');
      }
      // The stored key goes only where it was saved for: a typed address never receives it.
      const sameDestination = resolveBase({ environment, productionApiBase }) === resolveBase(stored);
      const typedKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      if (!typedKey && stored.apiKey && !sameDestination) return refuse('apiKey', 'Clé API requise pour cette adresse.');
      const cfg = { environment, apiKey: typedKey || stored.apiKey, productionApiBase };
      if (!cfg.apiKey) return res.status(400).json({ ok: false, message: 'Clé API manquante.' });
      try {
        const client = clientFor(cfg);
        const products = await client.listProducts();
        let rateError = null;
        // The rate follows the product when one is selected and the connection is the stored one.
        if (stored.productId && products.some((p) => p.id === stored.productId) && cfg.apiKey === stored.apiKey && environment === stored.environment) {
          try { settingsModel.upsert(await measureRate(client, stored.productId)); } catch (err) { rateError = err.meetchMessage || err.message; }
        }
        return res.json({
          ok: true,
          products,
          message: products.length === 0 ? 'Aucun produit sur ce compte Meetch.' : (rateError ? `Taux non mesuré : ${rateError}` : undefined),
        });
      } catch (err) {
        // 422, never 401: the app logs the operator out on a 401 of its own API.
        const refused = err.status === 401 || err.status === 403;
        return res.status(refused ? 422 : 502).json({ ok: false, message: refused ? 'Clé refusée par Meetch.' : 'Meetch ne répond pas.' });
      }
    },

    // PUT /api/meetch/product — picks from the list just fetched, then measures the rate.
    async selectProduct(req, res) {
      const cfg = currentConfig();
      const productId = req.body && typeof req.body.productId === 'string' ? req.body.productId.trim() : '';
      if (!productId) return invalid(res, 'productId', 'Produit requis.');
      if (!cfg.apiKey) return res.status(400).json({ error: 'Clé API manquante.' });
      try {
        const client = clientFor(cfg);
        const product = (await client.listProducts()).find((p) => p.id === productId);
        if (!product) return invalid(res, 'productId', 'Produit introuvable sur ce compte Meetch.');
        const measured = await measureRate(client, productId);
        settingsModel.upsert({ productId, productLabel: product.title, ...measured });
        return res.json(settingsView());
      } catch (err) {
        // 422, never 401: the app logs the operator out on a 401 of its own API.
        const refused = err.status === 401 || err.status === 403;
        return res.status(refused ? 422 : 502).json({ error: refused ? 'Clé refusée par Meetch.' : 'Meetch ne répond pas.' });
      }
    },

    // POST /api/meetch/reservations/:id/retry — due now, and a pass right away.
    async retry(req, res) {
      const reservationId = Number(req.params.id);
      const cfg = currentConfig();
      const job = model.getByReservationId(reservationId, cfg.environment);
      if (!job) return res.status(404).json({ error: 'Aucune souscription Meetch pour cette réservation.' });
      const reservation = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(reservationId);
      if (reservation && isLocked(reservation)) return res.status(409).json({ error: 'Fiche verrouillée.' });
      const syncPending = job.status === 'active' && (job.errorKind === 'dates' || job.errorKind === 'amount');
      if (job.status === 'cancelled' || (job.status === 'active' && !syncPending)) {
        return res.status(409).json({ error: 'Cette souscription n’est pas en échec.' });
      }
      model.makeDue(job.id);
      await runPass('retry');
      return res.json({ meetch: this.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(reservationId)) });
    },

    // POST /api/meetch/reservations/:id/cancel — always a manual act (rule 21).
    async cancel(req, res) {
      const reservationId = Number(req.params.id);
      const cfg = currentConfig();
      const job = model.getByReservationId(reservationId, cfg.environment);
      const reservation = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(reservationId);
      if (reservation && isLocked(reservation)) return res.status(409).json({ error: 'Fiche verrouillée.' });
      if (!job || job.status !== 'active' || !job.meetchReference) return res.status(409).json({ error: 'Aucune souscription Meetch active à annuler.' });
      try {
        await clientFor(cfg).cancelSubscription(job.meetchReference);
        model.markCancelled(job.id);
        if (cfg.environment === 'production') createCommissions(db).book({ ratePercent: cfg.commissionPercent, now: now() });
        return res.json({ meetch: this.buildFicheBlock(reservation) });
      } catch (err) {
        return res.status(502).json({ error: `Annulation Meetch impossible : ${err.meetchMessage || err.message}` });
      }
    },

    // POST /api/meetch/reservations/:id/refundable-amount — rule 34: never automatic, the amount is the server's own.
    async refundableAmount(req, res) {
      const reservationId = Number(req.params.id);
      const cfg = currentConfig();
      const job = model.getByReservationId(reservationId, cfg.environment);
      const reservation = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(reservationId);
      if (!reservation || reservation.kind !== 'cancelled') return res.status(409).json({ error: 'Le séjour n’est pas annulé.' });
      if (!job || job.status !== 'active' || !job.meetchReference) return res.status(409).json({ error: 'Aucune souscription Meetch active.' });
      const amount = refundableOf(db, reservationId);
      try {
        await clientFor(cfg).sendRefundableAmount(job.meetchReference, {
          refundable_amount: amount, cancellation_date: String(reservation.cancelledAt || now().toISOString()).slice(0, 10),
        });
      } catch (err) {
        return res.status(502).json({ error: `Transmission à Meetch impossible : ${err.meetchMessage || err.message}` });
      }
      model.markRefundableSent(job.id, amount, now().toISOString());
      return res.json({ meetch: this.buildFicheBlock(reservation) });
    },

    /**
     * The fiche's `meetch` block (rule 22) — null when there is nothing to show: a platform stay, or no job.
     * `warning` ∈ line_removed_active | amount_changed | amount_not_sent | amount_waiting_payment | amount_line_behind | dates_not_sent | zero_amount |
     * paid_not_subscribed | null. `addressWarning` (rule 35) never blocks anything. A cancelled stay with an active policy
     * carries `refundableAmount` and `refundableSentAmount` (rule 34).
     */
    buildFicheBlock(reservation) {
      if (!reservation || !isDirectChannel(reservation.platform)) return null;
      if (!model || typeof model.getByReservationId !== 'function') return null;
      const cfg = currentConfig();
      const job = model.getByReservationId(reservation.id, cfg.environment);
      const line = db.prepare(`
        SELECT ro.totalPrice, ro.offered, ro.soldAt FROM read_reservation_options ro
        JOIN read_options o ON o.id = ro.optionId
        WHERE ro.reservationId = ? AND o.isCancellationInsurance = 1
      `).get(reservation.id);
      const hasInsuranceLine = Boolean(line);
      const client = db.prepare('SELECT * FROM read_clients WHERE id = ?').get(reservation.clientId) || {};
      const addressWarning = reservation.kind === 'reservation' && hasNoAddress(client) ? 'Adresse du client manquante' : null;
      const funding = createFunding({ db, statesOf });
      if (!job) {
        if (!line || !connectionReady(cfg) || reservation.kind !== 'reservation') return null;
        const bare = {
          reference: null, premiumAmount: null, billedAmount: null, totalPercent: null,
          insuredAmount: null, currentInsuredAmount: null, lastError: null, addressWarning,
        };
        // Paid but the stay has started: the pass never subscribes it (rule 14), the guest is not covered (rule 22).
        if (isLocked(reservation)) {
          const sold = Number(line.offered) || Number(line.totalPrice) > 0;
          // Only a line sold while Meetch was live: a stay insured under Neat, or before Meetch was connected, has no policy to buy (rule 27).
          const soldWhileLive = model.soldWhileLive(line.soldAt || reservation.createdAt);
          return sold && soldWhileLive && model.isMoneyEngaged(reservation.id) ? { ...bare, status: 'not_subscribed', warning: 'paid_not_subscribed', caption: null } : null;
        }
        if (!Number(line.offered) && !(Number(line.totalPrice) > 0)) {
          return { ...bare, status: 'not_subscribed', warning: 'zero_amount', caption: null };
        }
        const caption = funding.paid(reservation) ? 'Paiement reçu, souscription après rapprochement.' : 'Souscription après paiement et rapprochement.';
        return { ...bare, status: 'pending', warning: null, caption: funding.covers(reservation) ? null : caption };
      }
      const cancelled = reservation.kind === 'cancelled';
      let warning = null;
      let currentInsured = null;
      if (job.status === 'active' && !cancelled) {
        if (!hasInsuranceLine) warning = 'line_removed_active';
        else if (job.errorKind === 'dates') warning = 'dates_not_sent';
        else {
          try {
            const insured = buildStaySnapshot(db, reservation).insuredAmount;
            if (job.insuredAmount != null && Math.abs(insured - Number(job.insuredAmount)) >= 0.01) {
              currentInsured = insured;
              if (job.errorKind === 'amount') warning = 'amount_not_sent';
              else {
                // The new premium as the fiche can tell without a call: the measured rate.
                const due = Math.round(insured * Number(cfg.ratePercent || 0));
                const higher = due > Math.round(Number(job.premiumAmount || 0) * 100) && !isLocked(reservation);
                if (higher && !funding.reaches(funding.inHandCents(reservation), due)) warning = 'amount_waiting_payment';
                else if (higher && !funding.lineCarries(reservation, due)) warning = 'amount_line_behind';
                else warning = 'amount_changed';
              }
            }
          } catch (err) {
            logger.warn(`[meetch] amount check skipped: ${err.message}`);
          }
        }
      }
      return {
        status: job.status,
        reference: job.meetchReference || null,
        premiumAmount: job.premiumAmount ?? null,
        billedAmount: job.billedAmount ?? null,
        totalPercent: job.insuredAmount && job.billedAmount != null ? round2((job.billedAmount / job.insuredAmount) * 100) : null,
        insuredAmount: job.insuredAmount ?? null,
        currentInsuredAmount: currentInsured,
        lastError: warning === 'amount_not_sent' ? `Réponse de Meetch : ${job.lastError}` : (job.status === 'failed' ? failureMessage(job) : null),
        caption: null,
        warning,
        addressWarning,
        ...(cancelled && job.status === 'active'
          ? { refundableAmount: refundableOf(db, reservation.id), refundableSentAmount: job.sentRefundableAmount ?? null }
          : {}),
      };
    },
  };
}

module.exports = { failureMessage, createMeetchController };
