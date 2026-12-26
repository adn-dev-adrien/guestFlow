/**
 * Meetch subscription worker (specs/plugins/meetch-cancellation-insurance.md §3.3).
 *
 * One pass = scan (enqueue qualifying stays, drop disqualified pending jobs) + subscribe the due jobs (live premium →
 * POST, a duplicate order reference adopted) + send the new dates of the active policies. A failure schedules the
 * next attempt on the back-off ladder and pushes once per job. Everything is injected, so tests drive a whole pass
 * without network or timers. NOTHING here ever blocks a reservation flow: callers fire-and-forget the pass.
 */

const sdk = require('../sdk');
const { connectionReady, round2 } = require('./pricing');
const { buildSubscriptionBody, buildItem, DataRefusal } = require('./subscriptionPayload');

const isDirectChannel = (platform) => sdk.coreModule('platformNameFormat').isDirectChannel(platform);

// Timeout, network, rate limit, server error: the same request may succeed later.
const isTransient = (err) => !err || err.status === undefined || err.status === 429 || err.status >= 500;

function errorKindOf(err) {
  if (err instanceof DataRefusal) return 'data';
  return isTransient(err) ? 'transient' : 'refused';
}

/**
 * What the stay says about its insurance, replayed through the SAME engine as the fiche (locked snapshots
 * included): the insured amount (accommodation only, rule 8) and the sold line's total.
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
    insuredAmount: round2(Number(quote.cancellationInsuredAmount || 0)),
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
  const { price: premium } = await meetch.computePricing(cfg.productId, snapshot.insuredAmount);
  const body = buildSubscriptionBody({
    reservation, client: clientRow, propertyName: propertyNameOf(db, reservation.propertyId),
    productId: cfg.productId, insuredAmount: snapshot.insuredAmount, premium, now: now(),
  });
  let created;
  try {
    created = await meetch.createSubscription(body);
  } catch (err) {
    // A retry never creates a second policy: a duplicate order reference (a 4xx) is looked up and adopted (rule 16).
    if (!(err.status >= 400 && err.status < 500)) throw err;
    // A lookup that fails or finds nothing leaves the create call's own error (message and kind) standing.
    const existing = await meetch.findByOrderReference(body.order_reference).catch(() => null);
    if (!existing) throw err;
    created = existing;
  }
  if (!created.reference) throw Object.assign(new Error('Meetch returned no subscription reference'), { status: 502 });
  model.markActive(job.id, {
    reference: created.reference,
    insuredAmount: snapshot.insuredAmount,
    premiumAmount: premium,
    billedAmount: snapshot.insuranceAmount,
    startDate: reservation.startDate,
    endDate: reservation.endDate,
  });
  logger.log(`[meetch] subscribed reservation ${job.reservationId} (${body.order_reference} → ${created.reference})`);
  return 'subscribed';
}

async function syncDates(deps, cfg, job) {
  const { db, model, buildClient } = deps;
  const reservation = db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(job.reservationId);
  if (!reservation) return;
  const clientRow = db.prepare('SELECT * FROM read_clients WHERE id = ?').get(reservation.clientId) || {};
  const item = buildItem({
    reservation, client: clientRow, propertyName: propertyNameOf(db, reservation.propertyId),
    insuredAmount: job.insuredAmount, premium: job.premiumAmount,
  });
  // The PUT carries ALL items (OpenAPI): the policy has one.
  await buildClient({ environment: cfg.environment, apiKey: cfg.apiKey, productionApiBase: cfg.productionApiBase })
    .updateSubscription(job.meetchReference, { items: [item] });
  model.markDatesSent(job.id, { startDate: reservation.startDate, endDate: reservation.endDate });
}

/**
 * deps: { db, settingsModel, model, buildClient, pushService, now?, logger? }
 * Returns { skipped? } or { enqueued, dropped, subscribed, failed, datesSent }.
 */
async function runMeetchSubscriptionPass(deps, reason = 'tick') {
  const { db, settingsModel, model, pushService, now = () => new Date(), logger = console } = deps;
  const cfg = settingsModel.config();
  // Rule 3: no connection → silent no-op, existing jobs untouched. Margin and notice link are pricing's, not the pass's.
  if (!connectionReady(cfg)) return { skipped: 'unconfigured' };
  const runDeps = { ...deps, now, logger };

  const envName = cfg.environment;
  const nowDate = now();
  const nowIso = nowDate.toISOString();
  const today = nowIso.slice(0, 10);

  let enqueued = 0;
  for (const row of model.findEligibleWithoutJob(envName, today)) {
    if (!isDirectChannel(row.platform)) continue;
    model.enqueue(row.id, envName);
    enqueued += 1;
  }
  const disqualified = model.listPendingDisqualified(envName, today);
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

  let datesSent = 0;
  for (const job of model.listDatesOutOfSync(envName, nowIso)) {
    try {
      await syncDates(runDeps, cfg, job);
      datesSent += 1;
    } catch (err) {
      model.markFailedAttempt(job.id, { error: err.meetchMessage || err.message, errorKind: 'dates', nowMs: nowDate.getTime() });
      logger.error(`[meetch] dates of reservation ${job.reservationId} not sent: ${err.message}`);
    }
  }

  const summary = { enqueued, dropped: disqualified.length, subscribed, failed, datesSent };
  if (enqueued || disqualified.length || subscribed || failed || datesSent) logger.log(`[meetch] pass (${reason}): ${JSON.stringify(summary)}`);
  return summary;
}

module.exports = { runMeetchSubscriptionPass, buildStaySnapshot, subscribeJob, syncDates, errorKindOf, isTransient };
