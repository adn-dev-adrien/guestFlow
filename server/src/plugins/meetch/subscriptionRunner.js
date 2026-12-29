/**
 * Meetch subscription worker (specs/plugins/meetch-cancellation-insurance.md §3.3).
 *
 * One pass = scan (enqueue the stays whose money is in hand, rule 38; drop the pending jobs that no longer qualify) +
 * subscribe the due jobs (live premium → POST, a duplicate order reference adopted) + send the new dates and amounts of
 * the active policies (rules 18, 33). A failure schedules the
 * next attempt on the back-off ladder and pushes once per job. Everything is injected, so tests drive a whole pass
 * without network or timers. NOTHING here ever blocks a reservation flow: callers fire-and-forget the pass.
 */

const sdk = require('../sdk');
const { connectionReady, round2 } = require('./pricing');
const { buildSubscriptionBody, buildItem, DataRefusal } = require('./subscriptionPayload');
const { createFunding } = require('./funding');
const { createCommissions } = require('./commissions');

const isDirectChannel = (platform) => sdk.coreModule('platformNameFormat').isDirectChannel(platform);

// Timeout, network, rate limit, server error: the same request may succeed later.
const isTransient = (err) => !err || err.status === undefined || err.status === 429 || err.status >= 500;

function errorKindOf(err) {
  if (err instanceof DataRefusal) return 'data';
  return isTransient(err) ? 'transient' : 'refused';
}

/**
 * What the stay says about its insurance, replayed through the SAME engine as the fiche (locked snapshots
 * included): the insured amount (the whole booking, rule 31) and the sold line's total.
 */
function buildStaySnapshot(db, reservation) {
  const { calculateReservationQuote } = sdk.coreModule('pricing');
  const { buildReservationEngineInput } = sdk.coreModule('reservationEngineInput');
  const quote = calculateReservationQuote(buildReservationEngineInput(db, reservation));
  if (quote.error) throw new Error(`quote failed: ${quote.error}`);
  const insuranceLines = (quote.optionLines || []).filter((line) => {
    const opt = db.prepare('SELECT isCancellationInsurance FROM read_options WHERE id = ?').get(line.optionId);
    return opt && Number(opt.isCancellationInsurance) === 1;
  });
  return {
    insuredAmount: round2(Number(quote.cancellationInsuredBookingAmount || 0)),
    insuranceAmount: insuranceLines.length ? round2(Number(quote.cancellationInsuredLineTotal ?? insuranceLines.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0))) : 0,
  };
}

const propertyNameOf = (db, propertyId) => {
  const row = db.prepare('SELECT name FROM read_properties WHERE id = ?').get(propertyId);
  return row ? String(row.name || '') : '';
};

function notifyBody({ who, reservation, kind }) {
  const tail = kind === 'transient' ? 'Meetch indisponible, nouvelle tentative programmée.' : 'Données refusées, à corriger.';
  return `${who} — ${reservation.startDate} → ${reservation.endDate}. ${tail}`;
}

async function subscribeJob(deps, cfg, job) {
  const { db, model, buildClient, now, logger } = deps;
  const reservation = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(job.reservationId);
  if (!reservation) { model.dropPending(job.id); return 'dropped'; }
  const snapshot = buildStaySnapshot(db, reservation);
  const clientRow = db.prepare('SELECT * FROM read_clients WHERE id = ?').get(reservation.clientId) || {};
  const meetch = buildClient({ environment: cfg.environment, apiKey: cfg.apiKey, productionApiBase: cfg.productionApiBase });
  if (snapshot.insuredAmount <= 0) throw new DataRefusal('Montant assuré nul.');

  // The premium is Meetch's, live, never the cache (rule 15).
  const { price: premium, taxes } = await meetch.computePricing(cfg.productId, snapshot.insuredAmount);
  const body = buildSubscriptionBody({
    reservation, client: clientRow, propertyName: propertyNameOf(db, reservation.propertyId),
    productId: cfg.productId, insuredAmount: snapshot.insuredAmount, premium, now: now(),
  });
  let created;
  let adopted = false;
  try {
    created = await meetch.createSubscription(body);
  } catch (err) {
    // A retry never creates a second policy: a duplicate order reference (a 4xx) is looked up and adopted (rule 16).
    if (!(err.status >= 400 && err.status < 500)) throw err;
    // A lookup that fails or finds nothing leaves the create call's own error (message and kind) standing.
    const existing = await meetch.findByOrderReference(body.order_reference).catch(() => null);
    if (!existing) throw err;
    created = existing;
    adopted = true;
  }
  if (!created.reference) throw Object.assign(new Error('Meetch returned no subscription reference'), { status: 502 });
  model.markActive(job.id, {
    reference: created.reference,
    insuredAmount: snapshot.insuredAmount,
    premiumAmount: premium,
    premiumTaxes: taxes,
    billedAmount: snapshot.insuranceAmount,
    // An adopted policy may hold older figures (the stay moved since the lost answer): no date recorded = the next sync sends the full item.
    startDate: adopted ? null : reservation.startDate,
    endDate: adopted ? null : reservation.endDate,
  });
  logger.log(`[meetch] subscribed reservation ${job.reservationId} (${body.order_reference} → ${created.reference})`);
  return 'subscribed';
}

const amountDiffers = (a, b) => a != null && b != null && Math.abs(Number(a) - Number(b)) >= 0.01;
const clientOfMeetch = (deps, cfg) => deps.buildClient({ environment: cfg.environment, apiKey: cfg.apiKey, productionApiBase: cfg.productionApiBase });

/**
 * One active policy against its stay (rules 18, 33): 'sent' | 'none'. The dates go with what Meetch holds when the new
 * amount cannot go yet. Throws with `syncKind` = 'amount' | 'dates'.
 */
async function syncPolicy(deps, cfg, job, { today, funding }) {
  const { db, model } = deps;
  const reservation = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(job.reservationId);
  if (!reservation) return 'none';
  const datesOut = job.sentStartDate !== job.stayStart || job.sentEndDate !== job.stayEnd;
  let next = { insuredAmount: job.insuredAmount, premiumAmount: job.premiumAmount, premiumTaxes: job.premiumTaxes, billedAmount: job.billedAmount };
  let amountOut = false;
  let syncKind = 'dates';
  try {
    // A removed line is the operator's to cancel, and a started stay keeps what was declared.
    if (Number(job.insured) && !sdk.coreModule('stayClock').dayReached(reservation.startDate, today) && job.insuredAmount != null) {
      syncKind = 'amount';
      const snapshot = buildStaySnapshot(db, reservation);
      if (snapshot.insuredAmount > 0 && amountDiffers(snapshot.insuredAmount, job.insuredAmount)) {
        // shortcut: an increase waiting for its money asks Meetch the premium at every pass; fine for a handful of stays.
        const { price, taxes } = await clientOfMeetch(deps, cfg).computePricing(cfg.productId, snapshot.insuredAmount);
        const { toCents } = sdk.coreModule('money');
        // Rule 38 — a higher premium waits until the money in hand covers it and the guest's line carries it.
        if (toCents(price) <= toCents(job.premiumAmount)
          || (funding.reaches(funding.inHandCents(reservation), toCents(price)) && funding.lineCarries(reservation, toCents(price)))) {
          next = { insuredAmount: snapshot.insuredAmount, premiumAmount: price, premiumTaxes: taxes, billedAmount: snapshot.insuranceAmount };
          amountOut = true;
        }
      }
    }
    if (!amountOut) syncKind = 'dates';
    if (!datesOut && !amountOut) {
      if (job.errorKind) model.clearSyncError(job.id);
      return 'none';
    }
    const clientRow = db.prepare('SELECT * FROM read_clients WHERE id = ?').get(reservation.clientId) || {};
    const item = buildItem({
      reservation, client: clientRow, propertyName: propertyNameOf(db, reservation.propertyId),
      insuredAmount: next.insuredAmount, premium: next.premiumAmount,
    });
    // The PUT carries ALL items (OpenAPI): the policy has one.
    await clientOfMeetch(deps, cfg).updateSubscription(job.meetchReference, { items: [item] });
  } catch (err) {
    err.syncKind = syncKind;
    throw err;
  }
  model.markSynced(job.id, { startDate: reservation.startDate, endDate: reservation.endDate, ...next });
  return 'sent';
}

/** Rule 39 — asks again the tax Meetch did not state; kept only when it goes with the premium declared. */
async function completeTaxes(deps, cfg, today) {
  const { model, logger } = deps;
  for (const job of model.listWithoutTaxes(cfg.environment, today)) {
    try {
      const { price, taxes } = await clientOfMeetch(deps, cfg).computePricing(cfg.productId, job.insuredAmount);
      if (taxes !== null && !amountDiffers(price, job.premiumAmount)) model.setPremiumTaxes(job.id, taxes);
      else logger.error(`[meetch] commission of reservation ${job.reservationId} not booked: no tax stated for its premium`);
    } catch (err) {
      logger.error(`[meetch] tax of reservation ${job.reservationId} not read: ${err.message}`);
    }
  }
}

/** Rule 38 — arrival within 2 days, insurance paid but not reconciled: one push per stay. */
async function remindUnreconciled(deps, envName, reservation, nowIso) {
  const { db, model, pushService, logger } = deps;
  if (!pushService || model.wasReminded(reservation.id, envName)) return;
  const c = db.prepare('SELECT lastName, firstName FROM read_clients WHERE id = ?').get(reservation.clientId) || {};
  const who = [c.firstName, c.lastName].filter(Boolean).join(' ') || `réservation ${reservation.id}`;
  try {
    await pushService.sendToPref('meetch', {
      title: 'Assurance Meetch non souscrite',
      body: `${who} — arrivée le ${reservation.startDate}. Paiement reçu, à rapprocher avant la souscription.`,
      url: `/reservations/${reservation.id}`,
    });
    model.markReminded(reservation.id, envName, nowIso);
  } catch (err) {
    logger.error(`[meetch] push notification failed: ${err.message}`);
  }
}

/**
 * deps: { db, settingsModel, model, buildClient, pushService, statesOf?, now?, logger? }
 * Returns { skipped? } or { enqueued, dropped, subscribed, failed, sent }.
 */
async function runMeetchSubscriptionPass(deps, reason = 'tick') {
  const { db, settingsModel, model, pushService, now = () => new Date(), logger = console } = deps;
  const cfg = settingsModel.config();
  // Rule 3: no connection → silent no-op, existing jobs untouched. The notice link is pricing's, not the pass's.
  if (!connectionReady(cfg)) return { skipped: 'unconfigured' };
  const runDeps = { ...deps, now, logger };

  const envName = cfg.environment;
  const nowDate = now();
  const nowIso = nowDate.toISOString();
  const today = nowIso.slice(0, 10);
  const soon = new Date(nowDate.getTime() + 2 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const funding = createFunding({ db, statesOf: deps.statesOf, registerOf: deps.registerOf });
  const reservationOf = (id) => db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);

  let enqueued = 0;
  for (const row of model.findCandidatesWithoutJob(envName, today)) {
    if (!isDirectChannel(row.platform)) continue;
    const reservation = reservationOf(row.id);
    if (funding.covers(reservation)) {
      model.enqueue(row.id, envName);
      enqueued += 1;
    } else if (String(reservation.startDate) <= soon && funding.paid(reservation)) {
      await remindUnreconciled(runDeps, envName, reservation, nowIso);
    }
  }
  // Before the due jobs: a retry never subscribes a stay whose money is gone.
  const disqualified = model.listOpenJobs(envName, today)
    .filter((job) => !Number(job.eligible) || !funding.covers(reservationOf(job.reservationId)));
  disqualified.forEach((job) => model.dropPending(job.id));

  let subscribed = 0;
  let failed = 0;
  for (const job of model.listDue(envName, nowIso)) {
    try {
      if ((await subscribeJob(runDeps, cfg, job)) === 'subscribed') subscribed += 1;
    } catch (err) {
      failed += 1;
      const errorKind = errorKindOf(err);
      model.markFailedAttempt(job.id, { error: err.meetchMessage || err.message, errorKind, nowMs: nowDate.getTime() });
      logger.error(`[meetch] subscription of reservation ${job.reservationId} failed (${errorKind}): ${err.message}`);
      // Told once per job, not at each retry (rule 17).
      if (!job.lastNotifiedAt && pushService) {
        const reservation = db.prepare('SELECT startDate, endDate, clientId FROM read_reservations WHERE id = ?').get(job.reservationId) || {};
        const c = db.prepare('SELECT lastName, firstName FROM read_clients WHERE id = ?').get(reservation.clientId) || {};
        const who = [c.firstName, c.lastName].filter(Boolean).join(' ') || `réservation ${job.reservationId}`;
        try {
          await pushService.sendToPref('meetch', {
            title: 'Souscription Meetch en échec',
            body: notifyBody({ who, reservation, kind: errorKind }),
            url: `/reservations/${job.reservationId}`,
          });
          model.touchNotifiedAt(job.id, nowIso);
        } catch (pushErr) {
          logger.error(`[meetch] push notification failed: ${pushErr.message}`);
        }
      }
    }
  }

  let sent = 0;
  for (const job of model.listActiveDue(envName, nowIso)) {
    try {
      if ((await syncPolicy(runDeps, cfg, job, { today, funding })) === 'sent') sent += 1;
    } catch (err) {
      model.markFailedAttempt(job.id, { error: err.meetchMessage || err.message, errorKind: err.syncKind || 'dates', nowMs: nowDate.getTime() });
      logger.error(`[meetch] ${err.syncKind || 'dates'} of reservation ${job.reservationId} not sent: ${err.message}`);
    }
  }

  // Rule 39 — compared with the policies themselves, so a pass cut short is made up by the next one.
  if (envName === 'production') {
    if (cfg.commissionPercent != null) await completeTaxes(runDeps, cfg, today);
    createCommissions(db).book({ ratePercent: cfg.commissionPercent, now: nowDate });
  }

  const summary = { enqueued, dropped: disqualified.length, subscribed, failed, sent };
  if (enqueued || disqualified.length || subscribed || failed || sent) logger.log(`[meetch] pass (${reason}): ${JSON.stringify(summary)}`);
  return summary;
}

module.exports = { runMeetchSubscriptionPass, buildStaySnapshot, subscribeJob, syncPolicy, errorKindOf, isTransient };
