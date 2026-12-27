/**
 * ResourceBookingMoney — the cards of a session fiche that carry money: « Options » (with « Ventes de la séance »), « Finance » and the « Résumé tarifaire »
 * (specs/resources/outside-booking-fiche-page.md rules 26-29; map in §6). They are the reservation fiche's own parts — `OptionRow`, `AdjustedPriceBlock`,
 * `PaymentLedger`, the summary rows — fed with what the server answered for the session: the stored fiche, or the preview of the draft on screen.
 *
 * Nothing here adds, subtracts or rounds a price: amounts come as integer cents from the server and are only divided by 100 to be printed.
 */
import React, { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Divider, Stack, TextField, Typography,
} from '@mui/material';
import {
  AdjustedPriceBlock, CoverageFrame, FicheSectionCard, OfferButton, OfferedAmount, OptionRow, PaymentLedger, ReservationFormProvider, StatusBadge, SummaryCard,
  SummaryGroupLabel, SummaryRow, formatCurrency, usePaymentLedgerPanels,
} from '../sdk';
import BookingInvoiceBlock from './BookingInvoiceBlock';
import OfferedTimeField from './OfferedTimeField';
import { localIsoDate } from './localDate';

const euros = (cents) => (Number(cents) || 0) / 100;
const FROZEN_HELP = {
  seance: 'Montant figé — l’écart est absorbé par le total de la séance.',
  arrival: 'Montant figé — l’écart est absorbé par ce complément.',
  end: 'Montant figé — l’écart est absorbé par ce complément.',
};
const AUTO_LABEL = (amount) => `Calcul auto (${amount})`;
const HELD_REASON = 'Enregistrez la séance pour mettre à jour les paiements.';
const dayMonth = (iso) => (iso ? iso.split('-').reverse().slice(0, 2).join('/') : '');

// ---------------------------------------------------------------- Options

// The reservation fiche's wording (specs/options/option-categories.md rule 10).
const foldLabel = (count, others) => (count === 1 ? (others ? 'Voir l’autre' : 'Voir l’option') : `Voir les ${count} ${others ? 'autres' : 'options'}`);

const paidByWords = (label) => `Réglé par ${label}`;

function SalesBox({ lines }) {
  // Loop dec3 hourly-gift-7 — one line per sale (label, state, amount); « Détail » names what paid them, as « Ventes du séjour » does.
  const [open, setOpen] = useState(false);
  const detailed = lines.some((line) => line.paidBy.length > 0 || line.notTaken);
  return (
    <Box component="section" aria-label="Ventes de la séance" sx={{ mt: 2, p: 1.5, borderRadius: 1.5, bgcolor: 'background.default', display: 'grid', gap: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
        <Typography variant="subsectionHeader">Ventes de la séance</Typography>
        {detailed && (
          <Button size="small" aria-expanded={open} onClick={() => setOpen((v) => !v)} sx={{ minHeight: 44 }}>{open ? 'Masquer le détail' : 'Détail'}</Button>
        )}
      </Box>
      {lines.length === 0 && <Typography variant="body2" color="text.secondary">Aucune vente enregistrée.</Typography>}
      {lines.map((line) => (
        <Box key={line.ref} sx={{ display: 'grid', gap: 0.5 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, alignItems: 'baseline' }}>
            <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
              {line.quantity > 1 ? `${line.quantity} × ` : ''}{line.label} · <Box component="span" sx={{ fontWeight: 400, color: line.status === 'paid' ? 'success.text' : 'text.secondary' }}>{line.statusLabel}</Box>
            </Typography>
            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{formatCurrency(euros(line.totalCents))}</Typography>
          </Box>
          {open && (
            <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
              {line.paidBy.map((paid) => <StatusBadge key={`${paid.kind}-${paid.label}`} status="info" label={paidByWords(paid.label)} />)}
              {line.notTaken && <StatusBadge status="neutral" label="Non pris" />}
            </Box>
          )}
        </Box>
      ))}
    </Box>
  );
}

// `options` are the rows to switch (the fiche's, or the resource's « Options proposées » for a booking to create); `lines` the sale's lines, null while there is no sale to list.
export function OptionsCard({
  form, options, lines, summary, editable,
}) {
  const { values, setOption } = form;
  const totals = useMemo(() => new Map(((summary && summary.options) || []).map((o) => [o.articleRef, o.totalCents])), [summary]);
  const context = useMemo(() => ({
    form: {
      selectedOptions: Object.entries(values.options)
        .filter(([, o]) => o.quantity > 0)
        .map(([ref, o]) => ({
          optionId: ref, quantity: o.quantity, totalPrice: euros(totals.has(ref) ? totals.get(ref) : (options.find((x) => x.articleRef === ref) || {}).totalCents), inComplement: false,
        })),
      selectedResources: [],
      autoOptionsInComplement: [],
    },
    updateForm: () => {},
    quantityPersons: values.people,
    quantityNights: 1,
    setOptionEnabled: (ref, on) => setOption(ref, { quantity: on ? 1 : 0, offered: false }),
    setOptionQuantity: (ref, quantity) => setOption(ref, { quantity }),
    hideComplement: true,
  }), [values.options, values.people, totals, setOption, options]);
  const [expanded, setExpanded] = useState(false);
  // Rule 26 — on a stored booking, the options it carries (stored or switched on here) stay in view, the others fold; a new booking shows them all.
  const shown = (option) => !lines || option.selected || (values.options[option.articleRef] || {}).quantity > 0;
  const pinned = options.filter(shown);
  const folded = options.filter((option) => !shown(option));
  const row = (option) => (
    <OptionRow
      key={option.articleRef}
      opt={{
        id: option.articleRef,
        title: option.label,
        price: euros(option.priceRule.unitCents),
        priceType: 'session',
        priceLabel: option.priceRule.unitLabel || '',
        readOnly: !editable,
        readOnlyReason: 'Séance facturée : lecture seule.',
      }}
    />
  );
  return (
    <FicheSectionCard title="Options" data-testid="card-options">
      {options.length === 0 ? (
        <Typography variant="body2" color="text.secondary">Aucune option proposée pour cette ressource.</Typography>
      ) : (
        <ReservationFormProvider value={context}>
          {/* Unfolded, every option in the catalogue order in one list: switching one on never moves (and remounts) its row. */}
          <Stack spacing={1.5}>{(expanded ? options : pinned).map(row)}</Stack>
          {folded.length > 0 && (
            <Button size="small" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} sx={{ mt: 1, minHeight: 44 }}>
              {expanded ? 'Réduire' : foldLabel(folded.length, pinned.length > 0)}
            </Button>
          )}
        </ReservationFormProvider>
      )}
      {lines && <SalesBox lines={lines} />}
    </FicheSectionCard>
  );
}

// ---------------------------------------------------------------- Finance

const parseTyped = (raw) => {
  const text = String(raw == null ? '' : raw).trim().replace(/\s/g, '').replace(',', '.');
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : NaN;
};

export function FinanceCard({
  form, fiche, summary, editable, onRefresh, onSubmitMark, onModifySettlement, invoice, legacyPayment = null, onTakeBackPayment,
}) {
  const { values, patch, dirty } = form;
  const panels = usePaymentLedgerPanels();
  const { booking, ledger } = fiche;
  // Rule 36 — one row per bucket (the server's), then the payments the document holds. A bucket typed on this screen shows its typed total until it is saved.
  const bucketRows = useMemo(() => ledger.rows.map((row) => {
    let next = dirty ? { ...row, action: null } : row;
    const typed = values.ledger[row.key];
    if (typed != null && next.amountEdit) {
      next = { ...next, amount: euros(typed), amountCents: typed, amountEdit: { ...next.amountEdit, adjusted: true, help: FROZEN_HELP[row.key] || FROZEN_HELP.end } };
    }
    if (next.amountEdit && (typed != null || next.amountEdit.adjusted) && next.amountEdit.autoCents != null) {
      const patch = { ledgerKey: row.key, ledgerCents: null };
      next = { ...next, amountEdit: { ...next.amountEdit, reset: { label: AUTO_LABEL(formatCurrency(euros(next.amountEdit.autoCents))), patch } } };
    }
    return next;
  }), [ledger.rows, dirty, values.ledger]);
  const paymentRows = useMemo(() => ledger.payments.map((row) => {
    let next = row.action && row.action.kind === 'modify' && (!editable || dirty) ? { ...row, action: null } : row;
    if (dirty) {
      next = {
        ...next,
        action: null,
        split: next.split ? { ...next.split, settlements: next.split.settlements.map((s) => ({ ...s, edit: null })) } : next.split,
      };
    }
    return next;
  }), [ledger.payments, dirty, editable]);
  const rows = useMemo(() => [...bucketRows, ...paymentRows], [bucketRows, paymentRows]);
  const closing = { label: ledger.remaining.label, amount: ledger.remaining.settled ? null : ledger.remaining.amount, tone: ledger.remaining.tone };
  const session = summary && summary.session;
  const sessionCents = session ? session.brutCents : null;

  const checkAmount = async (rowKey, raw) => {
    const cents = parseTyped(raw);
    if (Number.isNaN(cents)) return { ok: false, reason: 'Montant invalide.' };
    return { ok: true, effects: cents === null ? ['Calcul automatique du montant.'] : [], formPatch: { ledgerKey: rowKey, ledgerCents: cents } };
  };

  // Loop dec3 hourly-gift-7 — the price tiles fold under « Ajuster le prix », as on the stay; what is set stays in plain text.
  const [adjustOpen, setAdjustOpen] = useState(false);
  const adjustFacts = [
    values.adjusted !== '' && `Prix séance ajusté : ${formatCurrency(Number(values.adjusted))}`,
    values.reduction !== '' && Number(values.reduction) > 0 && `Réduction : ${Number(values.reduction)} %`,
  ].filter(Boolean);
  const showInvoice = Boolean(invoice.booking.invoice) || invoice.later || Boolean(invoice.outcome);
  return (
    <FicheSectionCard
      title="Finance"
      asidePlacement="end"
      aside={(
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          {editable && <Button size="small" aria-expanded={adjustOpen} onClick={() => setAdjustOpen((v) => !v)} sx={{ minHeight: 44 }}>{adjustOpen ? 'Replier' : 'Ajuster le prix'}</Button>}
          <Button variant="outlined" color="warning" size="small" onClick={onRefresh} disabled={!editable || dirty}>
            Actualiser tarifs
          </Button>
        </Box>
      )}
      data-testid="card-finance"
    >
      <Stack spacing={2}>
        {/* Promo codes rule 17 — the code the session of the site was ordered with, worded by the server. */}
        {fiche.promo ? <Typography variant="body2" data-testid="fiche-promo">{fiche.promo.label}</Typography> : null}
        {!(adjustOpen && editable) && adjustFacts.length > 0 && (
          <Stack spacing={0.25}>
            {adjustFacts.map((fact) => <Typography key={fact} variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{fact}</Typography>)}
          </Stack>
        )}
        {adjustOpen && editable && (
        <AdjustedPriceBlock
          grossLabel="Prix séance brut"
          grossValue={sessionCents == null ? null : euros(sessionCents)}
          adjustedLabel="Prix séance ajusté"
          adjustedValue={values.adjusted}
          onCommitAdjusted={(value) => patch({ adjusted: value, ...(value !== '' ? { reduction: '' } : {}) })}
          disabled={!editable}
          formatAmount={formatCurrency}
        >
          <TextField
            label="Réduction (%)"
            type="number"
            value={values.reduction}
            onChange={(e) => patch({ reduction: e.target.value === '' ? '' : Number(e.target.value), adjusted: '' })}
            disabled={!editable}
            fullWidth
            size="small"
            sx={{ mt: 1.5 }}
            slotProps={{ htmlInput: { min: 0, max: 100 } }}
            helperText="Les ventes ajoutées plus tard ne sont pas couvertes."
          />
        </AdjustedPriceBlock>
        )}

        <Divider />

        <Box>
          <Typography variant="subsectionHeader" sx={{ mb: 1 }}>Paiements</Typography>
          {dirty && ledger.rows.some((row) => row.action) && (
            <Typography variant="caption" color="text.secondary" role="status" sx={{ display: 'block', mb: 1 }}>{HELD_REASON}</Typography>
          )}
          <PaymentLedger
            rows={rows}
            closing={closing}
            nextDueKey={ledger.nextDueKey || null}
            formatAmount={formatCurrency}
            panels={panels}
            today={localIsoDate()}
            locked={!editable}
            lockedReason="Séance facturée : les montants ne se modifient plus."
            onAction={() => {}}
            onSubmitMark={async (row, vals) => {
              const res = await onSubmitMark(row, vals);
              if (res && res.ok) panels.close();
              return res;
            }}
            onCheckAmount={checkAmount}
            onApplyAmount={(formPatch) => patch({ ledger: { ...values.ledger, [formPatch.ledgerKey]: formPatch.ledgerCents } })}
            amountLabelFor={() => 'Montant ajusté (€)'}
            onModifySettlement={editable ? async (settlementId, vals, closeSplit) => {
              const res = await onModifySettlement(settlementId, vals);
              if (res && res.ok) closeSplit();
              return res;
            } : undefined}
            footer={fiche.refunds.length > 0 ? (
              <Stack spacing={0.5} sx={{ mt: 1 }}>
                {fiche.refunds.map((refund) => <Alert key={refund.id} severity="warning">{[refund.label, refund.detail].filter(Boolean).join(' · ')}</Alert>)}
              </Stack>
            ) : null}
          />
          {legacyPayment && (
            <Box data-testid="legacy-payment" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 1.5, mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                {legacyPayment.label || 'Moyen non saisi'} · {dayMonth(legacyPayment.paidAt)} · {formatCurrency(legacyPayment.amount)}
              </Typography>
              {editable && (
                <Button size="small" color="inherit" onClick={onTakeBackPayment} disabled={invoice.busy || dirty} sx={{ minHeight: 44 }}>Retirer le paiement</Button>
              )}
            </Box>
          )}
        </Box>

        {showInvoice && (
          <>
            <Divider />
            <Box sx={{ display: 'grid', gap: 1.25 }}>
              <Typography variant="subsectionHeader">Facture</Typography>
              {invoice.outcome && <Alert severity="error">{invoice.outcome.message}</Alert>}
              <BookingInvoiceBlock
                booking={booking}
                qontoReady={invoice.qontoReady}
                offered={invoice.later || Boolean(invoice.outcome)}
                checked={false}
                onCheck={() => {}}
                cardDay={dayMonth(booking.payment && booking.payment.paidAt)}
                onIssue={invoice.issue}
                onAttach={invoice.attach}
                onPickTransaction={invoice.pickTransaction}
                busy={invoice.busy}
              />
            </Box>
          </>
        )}
      </Stack>
    </FicheSectionCard>
  );
}

// ---------------------------------------------------------------- Résumé tarifaire

function AdjustedSessionRow({ session }) {
  if (session.offered) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
        <Typography variant="body2" color="text.secondary">Prix séance</Typography>
        <OfferedAmount amount={euros(session.brutCents)} offered />
      </Box>
    );
  }
  if (!session.adjusted) return <SummaryRow label="Prix séance" amount={euros(session.totalCents)} />;
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
      <Typography variant="body2" color="text.secondary">Prix séance</Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
        <Box component="s" sx={{ color: 'text.secondary', fontWeight: 400, mr: 0.75 }}>{formatCurrency(euros(session.brutCents))}</Box>
        {formatCurrency(euros(session.totalCents))}
      </Typography>
    </Box>
  );
}

// Rule 36 — the groups of the summary by moment, as the stay's summary draws its complement buckets: what was sold at that moment, then the bucket's total (loud while owed).
function BucketGroup({ bucket, covered }) {
  const owed = bucket.remainingCents > 0;
  return (
    <Box data-testid={`summary-group-${bucket.key}`} sx={{ display: 'grid', gap: 0.75, pt: 0.5 }}>
      <SummaryGroupLabel>{bucket.group}</SummaryGroupLabel>
      {bucket.lines.map((line) => (
        <CoverageFrame key={line.lineId} coverage={covered(line.coverage)}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{line.label}{line.quantity > 1 ? ` ×${line.quantity}` : ''}</Typography>
            <OfferedAmount amount={euros(line.totalCents)} offered={line.offered} />
          </Box>
        </CoverageFrame>
      ))}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
        <Typography variant="body2" sx={{ color: owed ? 'error.main' : 'text.secondary', fontWeight: owed ? 600 : 400 }}>{bucket.label}</Typography>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{formatCurrency(euros(bucket.totalCents))}</Typography>
      </Box>
    </Box>
  );
}

export function SessionSummary({
  form, summary, subtitle, isNew, stored, pricePending, priceError, onRetry, offeredMax, editable,
}) {
  const { values, patch, setOption, dirty, preview } = form;
  if (!summary) {
    return (
      <SummaryCard subtitle={subtitle}>
        {priceError ? (
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1 }}>
            <Typography variant="body2" sx={{ color: 'error.main' }}>Prix indisponible</Typography>
            <Button size="small" onClick={onRetry} sx={{ minHeight: 44, minWidth: 44 }}>Réessayer</Button>
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary">{pricePending ? 'Calcul du prix…' : 'Créneau à sélectionner dans la fiche.'}</Typography>
        )}
      </SummaryCard>
    );
  }
  const { session } = summary;
  const moments = (summary.buckets || []).filter((bucket) => bucket.key !== 'seance');
  // A line sold at the door or after is read in its moment's group, not twice.
  const inMoments = new Set(moments.flatMap((bucket) => bucket.lines.map((line) => line.lineId)));
  const bookedOptions = summary.options.filter((option) => option.lineId == null || !inMoments.has(option.lineId));
  const showPaid = !isNew && !dirty && stored;
  // Rule 11 — what paid a line is the stored fiche's: a draft on screen or a booking to create shows none.
  const covered = (coverage) => (showPaid ? coverage : null);
  return (
    <SummaryCard subtitle={subtitle}>
      <Box aria-busy={pricePending || undefined} sx={{ display: 'grid', gap: 1, opacity: pricePending ? 0.55 : 1, transition: 'opacity 150ms ease-out', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>
        {moments.length > 0 && <SummaryGroupLabel>Séance</SummaryGroupLabel>}
        {session && (
          <CoverageFrame coverage={covered(session.coverage)}>
            <AdjustedSessionRow session={session} />
            {session.detail && (
              <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Typography variant="caption" color="text.secondary">({session.detail})</Typography>
              </Box>
            )}
          </CoverageFrame>
        )}
        {priceError && (
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1 }}>
            <Typography variant="body2" sx={{ color: 'error.main' }}>Prix indisponible</Typography>
            <Button size="small" onClick={onRetry} sx={{ minHeight: 44, minWidth: 44 }}>Réessayer</Button>
          </Box>
        )}
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>Temps offert</Typography>
          <OfferedTimeField
            compact
            value={values.offeredMinutes}
            max={offeredMax}
            onChange={(minutes) => patch({ offeredMinutes: minutes })}
            refusal={preview.refusal && /offert/i.test(preview.refusal) ? preview.refusal : null}
            disabled={!editable}
          />
        </Box>
        {summary.equipment && summary.equipment.totalCents > 0 && (
          <SummaryRow label={`${summary.equipment.label} × ${summary.equipment.quantity}`} amount={euros(summary.equipment.totalCents)} coverage={covered(summary.equipment.coverage)} />
        )}
        {bookedOptions.length > 0 && (
          <Box sx={{ display: 'grid', gap: 0.75, pt: 0.5 }}>
            <SummaryGroupLabel>Options</SummaryGroupLabel>
            {bookedOptions.map((option) => (
              <CoverageFrame key={option.articleRef} coverage={covered(option.coverage)}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                  <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{option.label}{option.quantity > 1 ? ` ×${option.quantity}` : ''}</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <OfferButton offered={option.offered} onClick={() => setOption(option.articleRef, { offered: !option.offered })} disabled={!editable} />
                    <OfferedAmount amount={euros(option.offered ? option.catalogueCents : option.totalCents)} offered={option.offered} />
                  </Box>
                </Box>
              </CoverageFrame>
            ))}
          </Box>
        )}
        {moments.map((bucket) => <BucketGroup key={bucket.key} bucket={bucket} covered={covered} />)}
        <Box sx={{ display: 'grid', gap: 0.5, pt: 0.5 }}>
          <SummaryRow label="Total HT" amount={euros(summary.htCents)} />
          {summary.vat.map((rate) => <SummaryRow key={rate.rate} label={`TVA ${String(rate.rate).replace('.', ',')} %`} amount={euros(rate.vatCents)} />)}
        </Box>
        <Box sx={{ pt: 0.5 }}>
          <SummaryRow label="Total de la séance" amount={euros(summary.totalCents)} strong color="primary.main" />
        </Box>
      </Box>
    </SummaryCard>
  );
}
