// specs/resources/outside-booking-fiche-page.md rule 39 + specs/plugins/plugins-phase-1-sdk.md rule 58 — the money-dialog invariants I1-I6, generated: the departure of an outside session
// (`ResourceDepartureDialog`, the departure SAS: its draft quote of the options chosen, the settlement, the commit). The driver and the invariants are in `moneyDialogsHarness.jsx`.
// The generated gestures are the options (toggles, quantities), the settlement choice, « Réessayer », the remount and the commit; the missing items and their quantities are held by
// ResourceDepartureDialog.steps.
import React from 'react';
import { vi } from 'vitest';
import { settingsApi as api } from '../services/settingsApi';
import ResourceDepartureDialog from '../plugins/hourly-resources/ResourceDepartureDialog';
import { departurePayload, OPTIONS } from '../plugins/hourly-resources/__tests__/departureFixtures';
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
vi.mock('../hooks/usePlugins', () => ({ usePlugin: () => true, usePlugins: () => ({ plugins: [] }) }));

const TITLE = 'Articles ajoutés';
const BASE = departurePayload();
const draftKeyOf = (body) => JSON.stringify([(body.options || []).map((e) => `${e.articleRef}x${e.quantity}${e.offered ? 'o' : ''}`), (body.missing || []).map((m) => `${m.itemId}x${m.quantity}`)]);
const paymentSig = (payment) => tenderSig(payment.tenders, payment.shortfall && payment.shortfall.kind);
// The server's quote, as the suites' stand-in prices it, answered synchronously: the options at the catalogue price within their bounds, all « end » lines.
function answerOf(body) {
  const lines = [];
  const refusals = [];
  (body.options || []).forEach((option, index) => {
    const article = OPTIONS.find((o) => o.articleRef === option.articleRef);
    if (!(option.quantity >= 1 && option.quantity <= article.max)) { refusals.push({ field: option.articleRef, code: 'QUANTITY_OUT_OF_BOUNDS', error: `Quantité : 1 à ${article.max}.` }); return; }
    const catalogueCents = option.quantity * article.unitCents;
    lines.push({
      id: null, ref: `draft:${index + 1}`, kind: 'extra', fulfilmentRef: null, label: article.label, detail: `${option.quantity} × ${(article.unitCents / 100).toFixed(2).replace('.', ',')} €`, components: [],
      quantity: option.quantity, unitCents: article.unitCents, totalCents: option.offered ? 0 : catalogueCents, catalogueCents, offered: Boolean(option.offered),
      status: option.offered ? 'offered' : 'due', statusLabel: option.offered ? 'Offerte' : 'À payer', settledCents: 0, vatRate: 20, legacy: false, draft: true, bucket: 'end',
    });
  });
  const endCents = lines.reduce((sum, l) => sum + l.totalCents, 0);
  const collect = { sessionCents: 0, arrivalCents: 0, endCents, totalCents: endCents };
  return { departure: { ...BASE, lines, collect, totals: { ...BASE.totals, totalCents: BASE.totals.totalCents + endCents, remainingCents: endCents }, quoted: true, refusals } };
}

// The wizard: the options are typed on « Pendant la séance », the settlement and the validation are on « Récapitulatif » (reached by « Oui » to the towels question).
const ORDER = ['Départ', 'Pendant la séance', 'Serviettes / peignoirs', 'Récapitulatif'];
const stepNow = () => ((document.querySelector('[data-testid="sas-step-title"]') || {}).textContent || null);
const onRecap = () => stepNow() === 'Récapitulatif';
async function toStep(ctx, title) {
  for (let guard = 0; guard < 8; guard += 1) {
    const here = stepNow();
    if (here === title) return true;
    if (!here) return false;
    const forward = ORDER.indexOf(here) < ORDER.indexOf(title);
    const button = forward ? findButton(ctx, /^(Commencer|Suivant|Oui)$/) : document.querySelector('[role="dialog"] [aria-label="Précédent"]');
    if (!button || button.disabled) return false;
    // eslint-disable-next-line no-await-in-loop
    await press(ctx, button);
    // eslint-disable-next-line no-await-in-loop
    await flush();
    ctx.track();
  }
  return stepNow() === title;
}
const leaveTyped = (ctx) => [...ctx.typed.keys()].filter((k) => k.startsWith('qty:')).forEach((k) => ctx.typed.delete(k));
async function around(ctx, title, work) {
  if (!(await toStep(ctx, title))) return false;
  const done = await work();
  await flush();
  ctx.track();
  leaveTyped(ctx);
  await toStep(ctx, 'Récapitulatif');
  return done;
}

let qtyCache = new WeakMap();
let seen = { options: [] };
function screenDraft() {
  if (stepNow() === 'Pendant la séance') {
    seen = {
      ...seen,
      options: articleRows(TITLE).map((row) => {
        const name = row.querySelector('p').textContent;
        const article = OPTIONS.find((a) => a.label === name);
        const input = row.querySelector('input');
        const offered = row.querySelector('button[aria-pressed="true"]') ? 'o' : '';
        let quantity = /^\d+$/.test(input.value.trim()) ? Number(input.value.trim()) : qtyCache.get(input);
        if (quantity != null) qtyCache.set(input, quantity);
        if (quantity == null) quantity = 1;
        return `${article ? article.articleRef : name}x${quantity}${offered}`;
      }),
    };
  }
  if (seen.options.length === 0) return null;
  return JSON.stringify([seen.options, []]);
}
const SETTLE = { 'CB / Chèque': 'card', 'Payé en liquide': 'cash' };
const chosen = () => [...document.querySelectorAll('[role="dialog"] button.MuiButton-contained')].map((b) => SETTLE[b.textContent.trim()]).find(Boolean) || null;
const dueOfAnswer = (answer) => (answer.departure || answer).collect.totalCents;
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
const validateButton = () => actionButton(/^(Valider et terminer|Enregistrement…)$/);
const ready = () => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent.trim() === 'Commencer');
async function walkToRecap(ctx) {
  seen = { options: [] };
  qtyCache = new WeakMap();
  if (!(await toStep(ctx, 'Récapitulatif'))) throw new Error(`the walk to the recap did not reach it (on ${stepNow()})`);
}

const adapter = {
  name: 'ResourceDepartureDialog',
  fixtures: [BASE],
  routes: () => ({
    getResourceDeparture: { kind: 'read', answer: () => ({ departure: BASE }) },
    searchResourceVisitArticles: { kind: 'read', answer: () => ({ groups: [] }) },
    quoteResourceDeparture: {
      kind: 'preview',
      channel: () => 'draft',
      key: (_id, body) => draftKeyOf(body),
      answer: (_id, body) => answerOf(body),
      silent: (_id, body) => answerOf(body),
    },
    commitResourceDeparture: { kind: 'commit', answer: () => ({ departure: BASE }) },
  }),
  render: (ctx) => <ResourceDepartureDialog open bookingId={5} onClose={() => { ctx.closed = true; }} onDone={() => { ctx.done = true; }} />,
  ready,
  setup: (ctx) => walkToRecap(ctx),
  onRemount: () => { qtyCache = new WeakMap(); seen = { options: [] }; },
  channels: [
    { name: 'draft', key: screenDraft, failureWords: (req) => [req.message, /Total indisponible|Montant indisponible/] },
  ],
  commitButton: validateButton,
  requirements: (ctx) => {
    const draft = ctx.states.draft;
    const out = [];
    if (draft.kind === 'fresh' && draft.req.answer.departure.refusals.length) out.push('the draft has refusals');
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
    return { known: state.kind === 'fresh' && !state.req.answer.departure.refusals.length, elements: [document.querySelector('[data-testid="remaining"]')] };
  },
  findTyped: (_ctx, ident) => {
    if (ident.startsWith('qty:')) { const row = articleRows(TITLE)[Number(ident.split(':')[1])]; return row ? [row.querySelector('input')] : []; }
    return [];
  },
  findTick: () => null,
  snapshot: () => ({ draft: screenDraft(), payment: screenPayment(), tick: null, offered: false }),
  commitCheck: (ctx, req, snap) => {
    const out = [];
    const [, body] = req.args;
    const sentDraft = (body.options && body.options.length) || (body.missing && body.missing.length) ? draftKeyOf(body) : null;
    if ((snap.draft || null) !== sentDraft) out.push(`the departure sent the draft ${sentDraft} for ${snap.draft} on screen`);
    const sentPay = body.payment ? paymentSig(body.payment) : null;
    if (sentPay !== snap.payment) out.push(`the departure sent the payment ${sentPay} for ${snap.payment} on screen`);
    return out;
  },
  ops: {
    addArticle: {
      weight: 3,
      gen: (rnd) => ({ label: rnd.pick(['Bière locale', 'Limonade']) }),
      run: (ctx, { label }) => around(ctx, 'Pendant la séance', () => {
        const toggle = document.querySelector(`[role="dialog"] input[aria-label="${label}"]`);
        return toggle && !toggle.checked ? press(ctx, toggle) : false;
      }),
    },
    stepper: {
      weight: 2,
      gen: (rnd) => ({ row: rnd.int(3), more: rnd.next() < 0.6 }),
      run: (ctx, { row, more }) => around(ctx, 'Pendant la séance', () => {
        const list = articleRows(TITLE);
        if (!list.length) return false;
        const target = list[row % list.length];
        return press(ctx, [...target.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === (more ? 'Un de plus' : 'Un de moins')));
      }),
    },
    typeQuantity: {
      weight: 1,
      gen: (rnd) => ({ row: rnd.int(3), value: rnd.pick(['3', '13', '', 'x', '2']) }),
      run: (ctx, { row, value }) => around(ctx, 'Pendant la séance', async () => {
        const list = articleRows(TITLE);
        if (!list.length) return false;
        const i = row % list.length;
        const done = await typeInto(ctx, list[i].querySelector('input'), value, `qty:${i}`);
        await flush();
        ctx.track();
        return done;
      }),
    },
    removeArticle: {
      weight: 1,
      gen: (rnd) => ({ row: rnd.int(3) }),
      run: (ctx, { row }) => around(ctx, 'Pendant la séance', () => {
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
        const button = findButton(ctx, label);
        return button && !button.disabled ? press(ctx, button) : false;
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

test('the departure of an outside session keeps the money-dialog invariants on every generated seed', async () => {
  const failures = await runFamily(adapter, api, { seeds: harnessSeeds([1, [3, 20], [8, 20], [110, 20], [229, 20]]), steps: harnessSteps(30) });
  expect(formatFailures(failures)).toBe('');
}, harnessTimeout(180000));
