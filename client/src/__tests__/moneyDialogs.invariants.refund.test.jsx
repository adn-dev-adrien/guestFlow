// specs/plugins/plugins-phase-1-sdk.md rule 58 (loop t26) — the money-dialog invariants I1-I6, generated: « Nouveau remboursement »
// (`RefundDialog`, specs/payments/refund-and-complement-math-on-the-server.md rule 8). The driver and the invariants are in `moneyDialogsHarness.jsx`.
import React from 'react';
import { vi } from 'vitest';
import { settingsApi as api } from '../services/settingsApi';
import DialogProvider from '../components/DialogProvider';
import RefundDialog from '../components/reservation/RefundDialog';
import {
  runFamily, formatFailures, harnessSeeds, harnessSteps, harnessTimeout, press, typeInto, actionButton, retryOp, remountOp,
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

const caps = (refundableTtc, availableTtc) => ({ transfer: availableTtc, cash: availableTtc, card: availableTtc, internal: refundableTtc });
const LINES = [
  { key: 'accommodation', label: 'Hébergement', bucket: 'accommodation', quantity: null, unitPrice: null, billedTtc: 600, refundedTtc: 0, requalifiedTtc: 0, refundableTtc: 600, availableTtc: 600, capByMethod: caps(600, 600), vatRate: 10 },
  { key: 'custom:ajout', label: 'Ajout', bucket: 'options', quantity: null, unitPrice: null, billedTtc: 16, refundedTtc: 0, requalifiedTtc: 0, refundableTtc: 16, availableTtc: 0, capByMethod: caps(16, 0), vatRate: 10 },
  { key: 'touristTax', label: 'Taxe de séjour', bucket: 'touristTax', quantity: null, unitPrice: null, billedTtc: 7.2, refundedTtc: 0, requalifiedTtc: 0, refundableTtc: 7.2, availableTtc: 4.8, capByMethod: caps(7.2, 4.8), vatRate: 0 },
];
const COLLECTED = 604.8;

const euros = (n) => `${n.toFixed(2).replace('.', ',')} €`;
// The field's reading, as the dialog sends it: a text that is not an amount asks nothing.
const toAmount = (text) => {
  const v = String(text ?? '').trim().replace(',', '.');
  if (v === '') return 0;
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
};
const key = (body) => JSON.stringify([body.method, (body.lines || []).map((l) => [l.key, l.amountTtc])]);

// What the server answers to a draft: each line against its ceiling for the means, the total against what was collected.
function answerOf(body) {
  const lines = body.lines.map((l) => {
    const line = LINES.find((x) => x.key === l.key);
    return { key: l.key, amountTtc: l.amountTtc, quantity: null, refused: l.amountTtc > line.capByMethod[body.method] };
  });
  const totalTtc = Math.round(lines.reduce((sum, l) => sum + l.amountTtc, 0) * 100) / 100;
  const over = lines.find((l) => l.refused);
  let refusal = null;
  if (totalTtc > 0 && over) {
    const line = LINES.find((x) => x.key === over.key);
    const cap = line.capByMethod[body.method];
    refusal = { tone: 'error', code: 'REFUND_EXCEEDS_LINE', text: cap > 0 ? `${line.label} : dépasse le remboursable de ${euros(Math.round((over.amountTtc - cap) * 100) / 100)}.` : `${line.label} : rien d’encaissé sur cette ligne.` };
  } else if (totalTtc > COLLECTED) {
    refusal = { tone: body.method === 'internal' ? 'warning' : 'error', code: 'REFUND_EXCEEDS_COLLECTED', text: `Dépasse l’encaissé de ${euros(Math.round((totalTtc - COLLECTED) * 100) / 100)}.` };
  }
  return { totalTtc, lines, refusal, canSubmit: totalTtc > 0 && !(refusal && refusal.tone === 'error') };
}

const boxes = () => [...document.querySelectorAll('[role="dialog"] input[type="checkbox"]')];
const amountInputs = () => [...document.querySelectorAll('[role="dialog"] input[inputmode="decimal"]')];
const methodOf = () => {
  const on = [...document.querySelectorAll('[role="dialog"] input[type="radio"]')].find((r) => r.checked);
  return on ? on.value : 'transfer';
};
// The ticked lines with their amount field, in the order the dialog sends them.
const screenLines = () => {
  const inputs = amountInputs();
  return boxes().filter((b) => b.checked).map((b, i) => ({ key: LINES[boxes().indexOf(b)].key, text: (inputs[i] || {}).value }));
};
const screenBody = () => {
  const lines = screenLines().map((l) => ({ key: l.key, amountTtc: toAmount(l.text) }));
  return { method: methodOf(), lines, readable: lines.every((l) => l.amountTtc != null) };
};
const amountOfLine = (index) => {
  const ticked = boxes().map((b, i) => (b.checked ? i : -1)).filter((i) => i >= 0);
  return amountInputs()[ticked.indexOf(index)] || null;
};
const submit = () => actionButton('Enregistrer le remboursement');

const adapter = {
  name: 'RefundDialog',
  fixtures: { lines: LINES, collected: COLLECTED },
  routes: () => ({
    previewReservationRefund: {
      kind: 'preview', channel: 'preview', key: (_id, body) => key(body), answer: (_id, body) => answerOf(body),
      silent: (_id, body) => ({ ...answerOf(body), canSubmit: false, refusal: null }),
    },
    createReservationRefund: { kind: 'commit', answer: () => ({ ok: true }) },
  }),
  render: () => (
    <DialogProvider>
      <RefundDialog open onClose={() => {}} reservationId={7} refundableLines={LINES} onSubmit={(payload) => api.createReservationRefund(7, payload)} />
    </DialogProvider>
  ),
  ready: () => boxes().length === LINES.length,
  channels: [{
    name: 'preview',
    delay: 200,
    key: () => { const b = screenBody(); return b.lines.length > 0 && b.readable ? key(b) : null; },
    refusal: (answer) => !answer.canSubmit,
    idleCommits: false,
  }],
  commitButton: submit,
  findTyped: (_ctx, ident) => { const el = amountOfLine(Number(ident.split(':')[1])); return el ? [el] : []; },
  requirements: () => {
    const b = screenBody();
    return [...(b.lines.length === 0 ? ['nothing ticked'] : []), ...(b.readable ? [] : ['amount unreadable'])];
  },
  liveness: (ctx) => {
    const button = submit();
    const state = ctx.states.preview;
    if (!button || !button.disabled || state.kind !== 'fresh' || !state.req.answer.canSubmit || ctx.server.pending().some((r) => r.kind === 'commit')) return null;
    return '« Enregistrer le remboursement » disabled on a fresh answer that allows it';
  },
  snapshot: () => ({ key: key(screenBody()) }),
  commitCheck: (_ctx, req, snap) => (key({ method: req.args[1].method, lines: req.args[1].lines }) !== snap.key ? [`the refund sent ${key(req.args[1])} for ${snap.key} on screen`] : []),
  afterCommitOk: async (ctx) => { ctx.done = true; },
  tenders: false,
  ops: {
    tick: {
      weight: 4,
      gen: (rnd) => ({ at: rnd.int(LINES.length) }),
      // A line with nothing collected is a disabled box: it cannot be focused or ticked, so the gesture is skipped.
      run: async (ctx, { at }) => { if (boxes()[at].disabled) return false; ctx.typed.delete(`Montant:${at}`); return press(ctx, boxes()[at]); },
    },
    amount: {
      weight: 4,
      applicable: () => amountInputs().length > 0,
      gen: (rnd) => ({ at: rnd.int(LINES.length), value: rnd.pick(['', '10', '12,5', '0', 'abc', '45', '100,01', '4,8', '7,2', '700']) }),
      run: (ctx, { at, value }) => typeInto(ctx, amountOfLine(at), value, `Montant:${at}`),
    },
    method: {
      weight: 2,
      gen: (rnd) => ({ at: rnd.int(4) }),
      run: (ctx, { at }) => press(ctx, [...document.querySelectorAll('[role="dialog"] input[type="radio"]')][at]),
    },
    retry: retryOp,
    commit: { weight: 2, commit: true, run: (ctx) => press(ctx, submit()) },
    remount: remountOp(() => boxes().length === LINES.length),
  },
};

test('« Nouveau remboursement » keeps the money-dialog invariants on every generated seed', async () => {
  const failures = await runFamily(adapter, api, { seeds: harnessSeeds([1, 2, 3, 4, 15, 24, [250, 60]]), steps: harnessSteps(30) });
  expect(formatFailures(failures)).toBe('');
}, harnessTimeout(120000));
