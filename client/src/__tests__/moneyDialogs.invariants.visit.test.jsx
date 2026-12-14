// specs/plugins/plugins-phase-1-sdk.md rule 58 (loop t26) — the money-dialog invariants I1-I6, generated: the arrival of an outside visit
// (`ResourceArrivalDialog`, the mini SAS: its draft quote, the invoice question of the payment typed, the commit). The driver and the
// invariants are in `moneyDialogsHarness.jsx`.
import React from 'react';
import { vi } from 'vitest';
import { settingsApi as api } from '../services/settingsApi';
import ResourceArrivalDialog from '../plugins/hourly-resources/ResourceArrivalDialog';
import { visitPayload, SUGGESTIONS } from '../plugins/hourly-resources/__tests__/arrivalVisitFixtures';
import {
  runFamily, formatFailures, harnessSeeds, harnessSteps, harnessTimeout, press, typeInto, findButton, actionButton, retryOp, remountOp, flush, centsOfText,
  articleRows, tenderSig,
} from './moneyDialogsHarness';

const apiDomains = await vi.hoisted(async () => (await import('./apiDomainMocks')).apiDomainMocks(async () => (await import('./moneyDialogsHarness')).apiModule()));
vi.mock('../services/settingsApi', () => apiDomains.settings());
vi.mock('../services/clientsApi', () => apiDomains.clients());
vi.mock('../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../services/pricingApi', () => apiDomains.pricing());
vi.mock('../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../services/paymentsApi', () => apiDomains.payments());
vi.mock('../services/financeApi', () => apiDomains.finance());
vi.mock('../services/emailsApi', () => apiDomains.emails());
vi.mock('../services/devisApi', () => apiDomains.devis());
vi.mock('../services/calendarApi', () => apiDomains.calendar());
vi.mock('../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../services/pluginsApi', () => apiDomains.plugins());
// The guest app's « Mon bain » step (guest-app-link-email.md rule 3) is not under test here: its link is refused, so the step is not drawn.
vi.mock('../plugins/guest-app/guestAppApi', () => ({ default: { getBathLink: () => Promise.reject(new Error('no link')) } }));
vi.mock('../hooks/usePlugins', () => ({ usePlugin: () => true, usePlugins: () => ({ plugins: [] }) }));

const TITLE = 'Articles ajoutés';
const BASE = visitPayload();
const draftKeyOf = (body) => JSON.stringify([body.offeredMinutes || 0, Boolean(body.sessionOffered), (body.extras || []).map((e) => `${e.articleRef}x${e.quantity}${e.offered ? 'o' : ''}`)]);
const paymentSig = (payment) => tenderSig(payment.tenders, payment.shortfall && payment.shortfall.kind);
const requestKey = (body) => (body.payment ? `${draftKeyOf(body)}|${paymentSig(body.payment)}` : draftKeyOf(body));
// The server's quote, as the suites' stand-in prices it (`fakeQuote`), answered synchronously: the session less its offered time, the
// extras at the catalogue price within their bounds, and with a payment typed the invoice question for it.
const CATALOGUE = { 'option:7': { label: 'Bière locale', unitCents: 650, max: 12 }, 'option:8': { label: 'Limonade', unitCents: 400, max: 12 } };
function answerOf(body) {
  const minutes = body.offeredMinutes || 0;
  const sessionTotal = body.sessionOffered ? 0 : 12000 - Math.round((minutes / 60) * 5000);
  const lines = BASE.lines.map((line) => (line.kind === 'session' && line.draft ? {
    ...line, totalCents: sessionTotal, offered: Boolean(body.sessionOffered),
    components: minutes ? [...line.components, { key: 'offered', label: 'Temps offert', detail: `${minutes} min`, amountCents: -(12000 - sessionTotal) }] : line.components,
  } : line));
  const refusals = [];
  (body.extras || []).forEach((extra, index) => {
    const article = CATALOGUE[extra.articleRef];
    if (!(extra.quantity >= 1 && extra.quantity <= article.max)) { refusals.push({ field: extra.articleRef, code: 'QUANTITY_OUT_OF_BOUNDS', error: `Quantité : 1 à ${article.max}.` }); return; }
    const catalogueCents = extra.quantity * article.unitCents;
    lines.push({
      id: null, ref: `draft:${index + 1}`, kind: 'extra', label: article.label, detail: `${extra.quantity} × ${(article.unitCents / 100).toFixed(2).replace('.', ',')} €`, components: [],
      quantity: extra.quantity, unitCents: article.unitCents, totalCents: extra.offered ? 0 : catalogueCents, catalogueCents, offered: Boolean(extra.offered),
      status: extra.offered ? 'offered' : 'due', statusLabel: extra.offered ? 'Offerte' : 'À payer', settledCents: 0, vatRate: 20, legacy: false, draft: true,
    });
  });
  const totalCents = lines.reduce((sum, l) => sum + l.totalCents, 0);
  const out = { ...BASE, lines, totals: { ...BASE.totals, totalCents, remainingCents: totalCents }, vatByRate: [{ rate: 20, vatCents: Math.round((totalCents * 20) / 120) }], quoted: true, refusals };
  if (body.payment) {
    const tenders = body.payment.tenders || [];
    const paid = tenders.reduce((sum, t) => sum + t.amountCents, 0);
    out.invoiceable = tenders.some((t) => t.internal) ? { ok: false, code: 'INTERNAL_CASH', reason: 'Caisse interne : hors comptabilité.' }
      : (paid === totalCents ? { ok: true, code: null, reason: null } : { ok: false, code: 'REMAINING_DUE', reason: 'Reste à payer : facture après le solde.' });
  }
  return out;
}

// The arrival SAS is the stay's wizard (specs/resources/outside-booking-fiche-page.md rules 31, 35): the draft is typed on « Prestations » (offered time, « Offrir ») and « Options »
// (the toggles, the added articles), the settlement, the invoice and the validation are on « Récapitulatif ». Every gesture walks to its step and comes back to the recap, where the
// screen is judged; what a step drew is read while the step is on screen and remembered after it (the draft cannot change off its step).
const ORDER = ['Arrivée', 'Séance', 'Prestations', 'Options', 'Récapitulatif'];
const stepNow = () => ((document.querySelector('[data-testid="sas-step-title"]') || {}).textContent || null);
const onRecap = () => stepNow() === 'Récapitulatif';
async function toStep(ctx, title) {
  for (let guard = 0; guard < 8; guard += 1) {
    const here = stepNow();
    if (here === title) return true;
    if (!here) return false;
    const forward = ORDER.indexOf(here) < ORDER.indexOf(title);
    const button = forward ? findButton(ctx, /^(Commencer|Suivant)$/) : document.querySelector('[role="dialog"] [aria-label="Précédent"]');
    if (!button || button.disabled) return false;
    // eslint-disable-next-line no-await-in-loop
    await press(ctx, button);
    // eslint-disable-next-line no-await-in-loop
    await flush();
    ctx.track();
  }
  return stepNow() === title;
}
// A step left takes its typed texts with it: the field is drawn again from the draft when the step is next reached.
const leaveTyped = (ctx) => [...ctx.typed.keys()].filter((k) => k.startsWith('qty:')).forEach((k) => ctx.typed.delete(k));
async function around(ctx, title, work) {
  if (!(await toStep(ctx, title))) return false;
  const done = await work();
  // What the step drew is read before it is left.
  await flush();
  ctx.track();
  leaveTyped(ctx);
  await toStep(ctx, 'Récapitulatif');
  return done;
}

// The last number each quantity field showed (a row keeps its field until removed).
let qtyCache = new WeakMap();
let seen = { time: [0, false], extras: [] };
function screenDraft() {
  const here = stepNow();
  if (here === 'Prestations') {
    const minutes = Number((document.querySelector('[role="group"][aria-label="Temps offert"] p') || {}).textContent || 0);
    const session = [...document.querySelectorAll('[role="dialog"] button[aria-pressed]')].find((b) => !b.closest('li') && /^Offer?t?/.test(b.textContent));
    seen = { ...seen, time: [minutes, Boolean(session && session.getAttribute('aria-pressed') === 'true')] };
  }
  if (here === 'Options') {
    seen = {
      ...seen,
      extras: articleRows(TITLE).map((row) => {
        const name = row.querySelector('p').textContent;
        const article = SUGGESTIONS.find((a) => a.label === name);
        const input = row.querySelector('input');
        const offered = row.querySelector('button[aria-pressed="true"]') ? 'o' : '';
        let quantity = /^\d+$/.test(input.value.trim()) ? Number(input.value.trim()) : qtyCache.get(input);
        if (quantity != null) qtyCache.set(input, quantity);
        if (quantity == null) quantity = 1;
        return `${article ? article.articleRef : name}x${quantity}${offered}`;
      }),
    };
  }
  const [minutes, sessionOffered] = seen.time;
  if (minutes === 0 && !sessionOffered && seen.extras.length === 0) return null;
  return JSON.stringify([minutes, sessionOffered, seen.extras]);
}
const SETTLE = { 'CB / Chèque': 'card', 'Payé en liquide': 'cash' };
const chosen = () => [...document.querySelectorAll('[role="dialog"] button.MuiButton-contained')].map((b) => SETTLE[b.textContent.trim()]).find(Boolean) || null;
// The payment the settlement buttons ask for: the whole remaining amount as one tender (`reportOf`). On the recap that amount is read on screen; on the steps before it the recap is
// not drawn, and the dialog still holds the amount of the draft's latest answer (the base visit while nothing is typed), which is what the model reads.
function screenPayment(ctx) {
  const method = onRecap() ? chosen() : seen.method;
  if (onRecap()) seen = { ...seen, method };
  if (!method) return null;
  let cents = null;
  if (onRecap()) {
    const remaining = document.querySelector('[data-testid="remaining"]');
    [cents] = remaining ? centsOfText(remaining.textContent) : [];
  } else if (ctx) {
    const state = ctx.channelState(adapter.channels[0], screenDraft());
    if (state.kind === 'idle') cents = dueOfAnswer(BASE);
    else if (state.kind === 'fresh') cents = dueOfAnswer(state.req.answer);
    else if (state.kind === 'pending') cents = ctx.server.accepted.draft ? dueOfAnswer(ctx.server.accepted.draft.answer) : dueOfAnswer(BASE);
  }
  if (cents == null) return null;
  return tenderSig([{ method: method === 'cash' ? 'cash' : 'card', cents, internal: method === 'cash' }], null);
}
const validateButton = () => actionButton(/^(Valider et terminer|Enregistrer|Créer la facture|Enregistrement…)$/);
const invoiceBox = () => document.querySelector('[data-testid="invoice-block"] input[type="checkbox"]');
// The dialog is loaded (its visit read, its sale blocks there) once the intro offers « Commencer ».
const ready = () => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent.trim() === 'Commencer');
const dueOfAnswer = (answer) => answer.totals.remainingCents;
async function walkToRecap(ctx) {
  seen = { time: [0, false], extras: [] };
  qtyCache = new WeakMap();
  if (!(await toStep(ctx, 'Récapitulatif'))) throw new Error(`the walk to the recap did not reach it (on ${stepNow()}; ${[...document.querySelectorAll('[role="dialog"] button')].map((b) => `${b.textContent}|${b.getAttribute('aria-label')}|${b.disabled}`).join(' ; ')})`);
}

const adapter = {
  name: 'ResourceArrivalDialog',
  fixtures: [BASE, { offered: [1250, 2500, 3750, 5000, 6250, 7500, 8750, 10000, 11250, 12000] }],
  routes: () => ({
    getResourceVisit: { kind: 'read', answer: () => BASE },
    searchResourceVisitArticles: { kind: 'read', answer: () => ({ groups: [] }) },
    quoteResourceVisit: {
      kind: 'preview',
      channel: (_id, body) => (body.payment ? 'invoice' : 'draft'),
      key: (_id, body) => requestKey(body),
      answer: (_id, body) => answerOf(body),
      silent: (_id, body) => ({ ...answerOf(body), ...(body.payment ? { invoiceable: { ok: false, code: 'NOTHING', reason: null, silent: true } } : {}) }),
    },
    commitResourceVisit: { kind: 'commit', answer: () => ({ visit: BASE, invoice: { ok: true } }) },
  }),
  render: (ctx) => <ResourceArrivalDialog open bookingId={5} onClose={() => { ctx.closed = true; }} onDone={() => { ctx.done = true; }} />,
  ready,
  setup: (ctx) => walkToRecap(ctx),
  onRemount: () => { qtyCache = new WeakMap(); seen = { time: [0, false], extras: [] }; },
  channels: [
    { name: 'draft', key: screenDraft, failureWords: (req) => [req.message, /Total indisponible|Montant indisponible/] },
    {
      name: 'invoice',
      reuseOnReenable: true,
      // The question is asked for the payment typed against the due of the draft on screen, once that draft is answered.
      key: (ctx) => {
        const pay = screenPayment(ctx);
        if (!pay) return null;
        // Asked once the draft on screen is answered (or there is none): before that the question waits, pending.
        const draft = ctx.channelState(adapter.channels[0], screenDraft());
        if (!['idle', 'fresh'].includes(draft.kind)) return null;
        return `${screenDraft() || draftKeyOf({})}|${pay}`;
      },
      idleCommits: true,
      figures: true,
      failureWords: (req) => [req.message, 'Facture non vérifiée pour ce paiement.'],
    },
  ],
  commitButton: validateButton,
  requirements: (ctx) => {
    const draft = ctx.states.draft;
    const out = [];
    if (draft.kind === 'fresh' && draft.req.answer.refusals.length) out.push('the draft has refusals');
    return out;
  },
  dueOf: (ctx) => {
    const state = ctx.states.draft;
    const dues = [];
    if (state.kind === 'idle') dues.push(dueOfAnswer(BASE));
    if (state.kind === 'fresh') dues.push(dueOfAnswer(state.req.answer));
    if (state.kind === 'pending') dues.push(ctx.server.accepted.draft ? dueOfAnswer(ctx.server.accepted.draft.answer) : dueOfAnswer(BASE));
    return dues;
  },
  nominal: (ctx) => {
    const state = ctx.states.draft;
    return { known: state.kind === 'fresh' && !state.req.answer.refusals.length, elements: [document.querySelector('[data-testid="remaining"]')] };
  },
  findTyped: (_ctx, ident) => {
    if (ident.startsWith('qty:')) { const row = articleRows(TITLE)[Number(ident.split(':')[1])]; return row ? [row.querySelector('input')] : []; }
    return [];
  },
  findTick: () => invoiceBox(),
  snapshot: () => ({ draft: screenDraft(), payment: screenPayment(), tick: invoiceBox() ? invoiceBox().checked : null, offered: false }),
  commitCheck: (ctx, req, snap) => {
    const out = [];
    const [, body] = req.args;
    const sentDraft = body.extras ? draftKeyOf(body) : null;
    if ((snap.draft || null) !== (body.extras || body.offeredMinutes != null ? sentDraft : null) && !(snap.draft == null && sentDraft === draftKeyOf({}))) out.push(`the arrival sent the draft ${sentDraft} for ${snap.draft} on screen`);
    const sentPay = body.payment ? paymentSig(body.payment) : null;
    if (sentPay !== snap.payment) out.push(`the arrival sent the payment ${sentPay} for ${snap.payment} on screen`);
    if (snap.tick != null && Boolean(body.invoice) && !snap.tick) out.push('the arrival asked an invoice the box did not tick');
    return out;
  },
  ops: {
    addArticle: {
      weight: 3,
      gen: (rnd) => ({ label: rnd.pick(['Bière locale', 'Limonade']) }),
      run: (ctx, { label }) => around(ctx, 'Options', () => {
        const toggle = document.querySelector(`[role="dialog"] input[aria-label="${label}"]`);
        return toggle && !toggle.checked ? press(ctx, toggle) : false;
      }),
    },
    offeredTime: {
      weight: 2,
      gen: (rnd) => ({ more: rnd.next() < 0.6 }),
      run: (ctx, { more }) => around(ctx, 'Prestations', () => press(ctx, findButton(ctx, more ? 'Plus 15 minutes' : 'Moins 15 minutes'))),
    },
    offerSession: {
      weight: 1,
      run: (ctx) => around(ctx, 'Prestations', () => press(ctx, [...document.querySelectorAll('[role="dialog"] button[aria-pressed]')].find((b) => !b.closest('li') && /^Offer?t?/.test(b.textContent)))),
    },
    stepper: {
      weight: 2,
      gen: (rnd) => ({ row: rnd.int(3), more: rnd.next() < 0.6 }),
      run: (ctx, { row, more }) => around(ctx, 'Options', () => {
        const list = articleRows(TITLE);
        if (!list.length) return false;
        const target = list[row % list.length];
        return press(ctx, [...target.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === (more ? 'Un de plus' : 'Un de moins')));
      }),
    },
    typeQuantity: {
      weight: 1,
      gen: (rnd) => ({ row: rnd.int(3), value: rnd.pick(['3', '13', '', 'x', '2']) }),
      run: (ctx, { row, value }) => around(ctx, 'Options', async () => {
        const list = articleRows(TITLE);
        if (!list.length) return false;
        const i = row % list.length;
        const done = await typeInto(ctx, list[i].querySelector('input'), value, `qty:${i}`);
        // Judged while the field is on screen: one commit later, the dialog has been through a render of its own.
        await flush();
        ctx.track();
        return done;
      }),
    },
    removeArticle: {
      weight: 1,
      gen: (rnd) => ({ row: rnd.int(3) }),
      run: (ctx, { row }) => around(ctx, 'Options', () => {
        const list = articleRows(TITLE);
        if (!list.length) return false;
        return press(ctx, [...list[row % list.length].querySelectorAll('button')].find((b) => b.textContent === 'Retirer'));
      }),
    },
    mode: {
      weight: 2,
      applicable: () => onRecap(),
      gen: (rnd) => ({ label: rnd.pick(['CB / Chèque', 'Payé en liquide', 'Pas maintenant']) }),
      async run(ctx, { label }) {
        ctx.tickSnap.clear();
        const button = findButton(ctx, label);
        return button && !button.disabled ? press(ctx, button) : false;
      },
    },
    tick: {
      weight: 2,
      applicable: () => Boolean(invoiceBox() && !invoiceBox().disabled),
      async run(ctx) {
        const box = invoiceBox();
        const ok = await press(ctx, box);
        if (ok) ctx.tickSnap.set('invoice', box.checked);
        return ok;
      },
    },
    retry: retryOp,
    commit: { weight: 2, commit: true, applicable: () => Boolean(validateButton()), run: (ctx) => press(ctx, validateButton()) },
    remount: {
      ...remountOp(ready),
      async run(ctx) {
        const base = remountOp(ready);
        await base.run(ctx);
        await walkToRecap(ctx);
        return true;
      },
    },
  },
};

// Seeds found by the long run (loop t26, 2026-11-19): a draft back to its answered value asked the invoice question / showed a save over a
// re-ask in flight; fixed in useLatestPreview (no re-ask of a draft already asked or answered).
test('the outside visit\'s arrival keeps the money-dialog invariants on every generated seed', async () => {
  const failures = await runFamily(adapter, api, { seeds: harnessSeeds([1, [3, 60], [8, 60], [110, 60], [229, 60], [271, 60], [402, 60], [782, 60], [895, 60]]), steps: harnessSteps(30) });
  expect(formatFailures(failures)).toBe('');
}, harnessTimeout(180000));
