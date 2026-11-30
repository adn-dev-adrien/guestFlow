/**
 * LinkTransactionDialog — « Rattacher des virements » (specs/accounting/reconciliation-assisted-matching.md rules
 * 1–8, 14). One dialog, both directions:
 *   - from a fiche: `reservationId` → the account's credits, plausible ones first, the rest folded;
 *   - from a credit (the page): `credit` fixed → the open receipts, plausible ones first, the rest folded.
 * The server lists, searches, allocates and refuses; this only draws the answers and sends ids. Nothing is
 * summed here: the footer is the server's preview (`/allocation-preview`), « Rattacher » stays disabled
 * until that preview is valid.
 *
 * « Autres fiches » (specs/accounting/reconciliation-link-any-fiche.md): in credit mode, a search by name, number or property also lists
 * the rows of ANY fiche (finished, already perçue…); from a fiche outside the period, the fiche's own rows are offered the same way.
 * Without a text token the server proposes « Fiches au montant exact » (rule 15, `otherFiches.exactAmount`) and the dialog announces the search (rule 16).
 *
 * Props: open, onClose, busy, onSubmit(pairs[{ transactionId, reservationId, ledgerKey, amountCents }]),
 *        reservationId? (fiche mode), credit? ({ transactionId, remainingCents, dateLabel, counterparty }, credit mode)
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Chip, Stack, TextField, Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  api, FormDialog, FocusKeeper, PlatformChip, LoadingState, useLatestPreview, PreviewFailure, isRetryable, useMoneyCommit,
} from '../sdk';
import AmountPairFields from './AmountPairFields';
import OtherFicheGroup from './OtherFicheGroup';
import { money, parseEuroInput, centsToInput } from './reconciliationShared';

const MAX_TICKED = 10;
const REASON_LABELS = { exact: 'montant exact', amount: '±5 €', name: 'nom', proposal: 'proposé pour cette fiche' };

function Row({ checked, disabled, onToggle, children }) {
  return (
    <Box
      component="label"
      sx={{
        display: 'flex', gap: 0.5, alignItems: 'flex-start', minHeight: 44, py: 0.75, cursor: disabled ? 'default' : 'pointer',
        borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 },
      }}
    >
      <Checkbox checked={checked} disabled={disabled} onChange={onToggle} sx={{ mt: -0.25 }} />
      <Box sx={{ minWidth: 0, flex: 1, pt: 0.5 }}>{children}</Box>
    </Box>
  );
}

function CreditRow({ credit, checked, disabled, onToggle }) {
  return (
    <Row checked={checked} disabled={disabled} onToggle={onToggle}>
      <Stack direction="row" sx={{ alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1 }}>
        <b style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{money(credit.remainingCents)}</b>
        <Typography component="span" variant="body2" color="text.secondary">{credit.dateLabel}</Typography>
      </Stack>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
        {credit.counterparty}{credit.reference ? ` · « ${credit.reference} »` : ''}
      </Typography>
      <Stack direction="row" gap={0.5} sx={{ mt: 0.5, flexWrap: 'wrap' }}>
        {(credit.reasons || []).map((r) => <Chip key={r} size="small" label={REASON_LABELS[r]} color={r === 'exact' ? 'success' : 'default'} variant="outlined" />)}
        {credit.partlyUsedLabel && <Chip size="small" label={credit.partlyUsedLabel} variant="outlined" />}
        {credit.proposedElsewhere && <Chip size="small" label="proposé ailleurs" />}
      </Stack>
    </Row>
  );
}

function FicheRow({ row, checked, disabled, onToggle }) {
  return (
    <Row checked={checked} disabled={disabled} onToggle={onToggle}>
      <Typography component="div" variant="body2" sx={{ fontWeight: 600 }}>
        {row.label} · <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{money(row.amountCents)}</span>
      </Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>{row.detailLabel}</Typography>
    </Row>
  );
}

function ReceiptRow({ receipt, checked, disabled, onToggle }) {
  return (
    <Row checked={checked} disabled={disabled} onToggle={onToggle}>
      <Typography component="div" variant="body2" sx={{ fontWeight: 600 }}>
        {receipt.reservation.clientName || 'Client'} · {receipt.label}
        <PlatformChip platform={receipt.reservation.platform} sx={{ ml: 1 }} />
      </Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
        <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{money(receipt.openCents)}</span>
        {receipt.anchorDateLabel ? ` · ${receipt.anchorDateLabel}` : ''}{receipt.reservation.propertyName ? ` · ${receipt.reservation.propertyName}` : ''}
      </Typography>
    </Row>
  );
}

export default function LinkTransactionDialog({ open, onClose, busy = false, onSubmit, reservationId = null, credit = null }) {
  const creditMode = Boolean(credit);
  const runKey = open ? `${creditMode ? credit.transactionId : reservationId}` : 'closed';
  const [q, setQ] = useState('');
  const [ticked, setTicked] = useState([]);
  const [more, setMore] = useState([]);
  const [moreFiches, setMoreFiches] = useState([]);
  // Where the next « Autres fiches » page starts: the server's cursor over the fiches the text matches (undefined = the first page's).
  const [fichesNext, setFichesNext] = useState(undefined);
  const [rowsTicked, setRowsTicked] = useState([]);
  const [moreBusy, setMoreBusy] = useState(false);
  const [manual, setManual] = useState(null);

  useEffect(() => {
    if (!open) return;
    setQ(''); setTicked([]); setMore([]); setMoreFiches([]); setFichesNext(undefined); setRowsTicked([]); setManual(null);
  }, [open, reservationId, credit]);

  const list = useLatestPreview({
    fetcher: ({ query }) => (creditMode
      ? api.getReconciliationCandidates({ transactionId: credit.transactionId, q: query })
      : api.getReconciliationFicheCredits(reservationId, { q: query })),
    draft: { query: q },
    enabled: open,
    scope: creditMode ? credit.transactionId : reservationId,
    resetKey: runKey,
    delay: 250,
  });
  const base = list.data;
  useEffect(() => { setMore([]); setMoreFiches([]); setFichesNext(undefined); }, [base]);
  // A fiche outside the period offers its own rows: the credit alone would not say which row the money belongs to.
  const needsRow = Boolean(base && !creditMode && base.rows && base.rows.length > 0);

  const keyOf = (item) => (creditMode ? item.key : item.transactionId);
  const tickedIds = ticked;
  const toggleRow = (key) => {
    setManual(null);
    setRowsTicked((cur) => (cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]));
  };
  const toggle = (id) => {
    setManual(null);
    setTicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : (cur.length < MAX_TICKED ? [...cur, id] : cur)));
  };

  // The credits the lists showed, by id: the split fields name a pair by its transfer, not by a bare receipt.
  const known = useMemo(() => {
    const all = base ? [...base.likely, ...base.others.items, ...more] : [];
    if (creditMode) all.push(credit);
    return new Map(all.filter((c) => c.transactionId).map((c) => [c.transactionId, c]));
  }, [base, more, creditMode, credit]);

  const manualPairs = useMemo(() => {
    if (!manual) return null;
    return manual.map((m) => ({ transactionId: m.transactionId, reservationId: m.reservationId, ledgerKey: m.ledgerKey, amountCents: parseEuroInput(m.text) }));
  }, [manual]);
  const manualInvalid = manualPairs ? manualPairs.some((p) => p.amountCents == null) : false;

  const preview = useLatestPreview({
    fetcher: (d) => api.previewReconciliationAllocation(d.pairs ? { pairs: d.pairs }
      : (creditMode ? { transactionIds: [credit.transactionId], receiptKeys: d.ids }
        : { reservationId, transactionIds: d.ids, ...(d.rows && d.rows.length > 0 ? { receiptKeys: d.rows } : {}) })),
    // A split with an unreadable amount is still the split on screen (not asked): never the ticked transfers' draft, whose answer it
    // would show as its own (loop t25 UI25-1).
    draft: manualPairs ? { pairs: manualPairs } : { ids: tickedIds, rows: rowsTicked },
    enabled: open && !manualInvalid && (manualPairs ? manualPairs.length > 0 : tickedIds.length > 0 && (!needsRow || rowsTicked.length > 0)),
    scope: creditMode ? credit.transactionId : reservationId,
    resetKey: runKey,
    delay: 150,
  });
  const answer = preview.fresh && !preview.error ? preview.data : null;
  const shown = preview.error ? null : preview.data;
  // The money-dialog contract (plugins-phase-1-sdk rule 58): the list on screen, a fresh valid answer for the selection on screen.
  const commit = useMoneyCommit({ previews: [preview], questions: [Boolean(base), Boolean(answer && answer.valid), !manualInvalid] });

  const showMore = async () => {
    setMoreBusy(true);
    try {
      const offset = base.others.items.length + more.length;
      const page = creditMode
        ? await api.getReconciliationCandidates({ transactionId: credit.transactionId, q, offset })
        : await api.getReconciliationFicheCredits(reservationId, { q, offset });
      setMore((cur) => [...cur, ...page.others.items]);
    } finally { setMoreBusy(false); }
  };

  const showMoreFiches = async () => {
    setMoreBusy(true);
    try {
      const page = await api.getReconciliationCandidates({ transactionId: credit.transactionId, q, othersOffset: nextFiches });
      setMoreFiches((cur) => [...cur, ...page.otherFiches.items]);
      setFichesNext(page.otherFiches.nextOffset);
    } finally { setMoreBusy(false); }
  };

  const startManual = () => {
    if (!shown || !shown.pairs) return;
    setManual(shown.pairs.map((p) => ({ ...p, text: centsToInput(p.amountCents) })));
  };

  const submit = () => {
    if (!commit.ready) return;
    onSubmit(answer.pairs);
  };

  const others = base ? [...base.others.items, ...more] : [];
  const noLikely = base && base.likely.length === 0;
  const searching = Boolean(q.trim());
  // Rule 15 — without a text token the server proposes the fiches whose row matches the credit to the cent; a text token gives « Autres fiches ».
  const exactMode = Boolean(creditMode && base && base.otherFiches && base.otherFiches.exactAmount === true);
  const exactFiches = exactMode ? base.otherFiches.items : [];
  const fiches = creditMode && base && base.otherFiches && !exactMode ? [...base.otherFiches.items, ...moreFiches] : null;
  const showHint = Boolean(creditMode && base && !(base.otherFiches && !exactMode));
  const nextFiches = fichesNext === undefined ? (base && base.otherFiches ? base.otherFiches.nextOffset : null) : fichesNext;
  const empty = base && base.likely.length === 0 && base.others.total === 0 && !(fiches && fiches.length > 0) && exactFiches.length === 0;
  const atLimit = (key) => !tickedIds.includes(key) && tickedIds.length >= MAX_TICKED;
  const renderOtherRow = (row) => (
    <FicheRow key={row.key} row={row} checked={tickedIds.includes(row.key)} disabled={row.linkableCents === 0 || atLimit(row.key)} onToggle={() => toggle(row.key)} />
  );
  const renderItem = (item) => (creditMode
    ? <ReceiptRow key={keyOf(item)} receipt={item} checked={tickedIds.includes(keyOf(item))} disabled={!tickedIds.includes(keyOf(item)) && tickedIds.length >= MAX_TICKED} onToggle={() => toggle(keyOf(item))} />
    : <CreditRow key={keyOf(item)} credit={item} checked={tickedIds.includes(keyOf(item))} disabled={!tickedIds.includes(keyOf(item)) && tickedIds.length >= MAX_TICKED} onToggle={() => toggle(keyOf(item))} />);
  // The split fields keep their names while an amount is unreadable (no answer is current then, loop t25 UI25-1): a receipt's label is
  // not a figure of the split, so the latest answer names it.
  const named = shown || preview.last;
  const nameOfPair = (p) => {
    const r = named && named.receipts.find((x) => x.key === `${p.reservationId}|${p.ledgerKey}`);
    const from = known.get(p.transactionId);
    return `${from ? `${from.dateLabel} · ${money(from.remainingCents)} → ` : ''}${r ? r.label : p.ledgerKey}`;
  };
  // A refusal belongs under the field it is about: the pair's own, else its credit's or its receipt's. Only a fresh
  // answer counts: an older refusal would stay under a field the operator has since changed.
  const errorFor = (index) => {
    if (!preview.fresh || !shown) return null;
    const m = manual && manual[index];
    return shown.errors.find((e) => e.field === `pairs.${index}`)
      || (m && shown.errors.find((e) => e.field === `credit.${m.transactionId}` || e.field === `receipt.${m.reservationId}|${m.ledgerKey}`))
      || null;
  };
  const refusalsInFields = new Set(manual ? manual.flatMap((m, i) => { const e = errorFor(i); return e ? [e.field] : []; }) : []);

  return (
    <FormDialog
      open={open} onClose={onClose} maxWidth="sm" title="Rattacher des virements" submitLabel="Rattacher"
      onSubmit={submit} submitDisabled={!commit.ready} submitBusy={busy}
    >
      <FocusKeeper>
        {creditMode && (
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            <b>{money(credit.remainingCents)}</b> · {credit.dateLabel} · {credit.counterparty}
          </Typography>
        )}
        <TextField
          fullWidth size="small" sx={{ mt: 1.5, mb: 1 }} value={q} onChange={(e) => setQ(e.target.value)} type="search"
          label={creditMode ? 'Client, logement, date (12/03) ou montant' : 'Nom, date (12/03) ou montant (596,58)'}
          slotProps={{ htmlInput: { autoComplete: 'off', style: { fontSize: 16 } } }}
        />
        {!base && !list.error && <LoadingState />}
        <PreviewFailure error={list.error} onRetry={list.retry} fallback="Lecture impossible." />
        {base && !creditMode && (base.receipts || []).length > 0 && (
          <Box sx={{ mb: 1 }}>
            {base.receipts.map((r) => (
              <Typography key={r.key} variant="caption" color="text.secondary" component="div">
                {r.label} · <span style={{ whiteSpace: 'nowrap' }}>{money(r.openCents)}</span>{r.anchorDateLabel ? ` · ${r.anchorDateLabel}` : ''}
              </Typography>
            ))}
          </Box>
        )}
        {needsRow && (
          <Box sx={{ mb: 1 }}>
            <Typography variant="subtitle2">Ligne de la fiche</Typography>
            {base.rows.map((row) => (
              <FicheRow key={row.key} row={row} checked={rowsTicked.includes(row.key)} disabled={row.linkableCents === 0} onToggle={() => toggleRow(row.key)} />
            ))}
          </Box>
        )}
        {empty && searching && (
          <Box sx={{ py: 2 }}>
            <Typography variant="body2">Aucun virement ne correspond à « {q.trim()} ».</Typography>
            <Button size="small" onClick={() => setQ('')} sx={{ textTransform: 'none', minHeight: 44 }}>Effacer la recherche</Button>
          </Box>
        )}
        {empty && !searching && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
            {creditMode ? 'Aucune échéance à rattacher.' : 'Aucun virement disponible : tous les crédits lus sont déjà rattachés.'}
          </Typography>
        )}
        {base && !empty && (
          <>
            {(!noLikely || exactFiches.length === 0) && (
              <Typography variant="subtitle2" sx={{ mt: 1 }}>{creditMode ? 'Échéances probables' : 'Correspondances probables'}</Typography>
            )}
            {noLikely
              ? exactFiches.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>{creditMode ? 'Aucune échéance proche du montant du virement.' : 'Aucun virement proche du montant attendu.'}</Typography>
              : <Box>{base.likely.map(renderItem)}</Box>}
            {exactFiches.length > 0 && (
              <Box sx={{ mt: 1.5 }}>
                <Typography variant="subtitle2">Fiches au montant exact</Typography>
                <OtherFicheGroup fiches={exactFiches} renderRow={renderOtherRow} />
              </Box>
            )}
            {base.others.total > 0 && (
              <Box component="details" open={(noLikely && exactFiches.length === 0) || searching} sx={{ mt: 1 }}>
                <Box component="summary" sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 600, minHeight: 44, display: 'flex', alignItems: 'center', gap: 0.5, listStyle: 'none', '&::-webkit-details-marker': { display: 'none' }, '& .chev': { transition: 'transform 150ms' }, 'details[open] > & .chev': { transform: 'rotate(180deg)' }, '@media (prefers-reduced-motion: reduce)': { '& .chev': { transition: 'none' } } }}>
                  <ExpandMoreIcon className="chev" fontSize="small" />
                  {creditMode ? `Toutes les échéances ouvertes (${base.others.total})` : `Tous les virements disponibles (${base.others.total})`}
                </Box>
                <Box>{others.map(renderItem)}</Box>
                {others.length < base.others.total && (
                  <Button fullWidth variant="text" disabled={moreBusy} onClick={showMore} sx={{ textTransform: 'none', minHeight: 44 }}>Afficher plus</Button>
                )}
              </Box>
            )}
          </>
        )}

        {fiches && searching && (
          <Box sx={{ mt: 1.5 }}>
            <Typography variant="subtitle2">{`Autres fiches (${nextFiches == null ? fiches.length : base.otherFiches.total})`}</Typography>
            {fiches.length === 0
              ? <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>Aucune fiche ne correspond à « {q.trim()} ».</Typography>
              : <OtherFicheGroup fiches={fiches} renderRow={renderOtherRow} />}
            {nextFiches != null && (
              <Button fullWidth variant="text" disabled={moreBusy} onClick={showMoreFiches} sx={{ textTransform: 'none', minHeight: 44 }}>Afficher plus</Button>
            )}
          </Box>
        )}
        {showHint && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1.5 }}>
            Pas trouvé ? Tapez le nom du client : les fiches de toutes dates apparaissent.
          </Typography>
        )}

        {tickedIds.length > 0 && (
          <Box sx={{ position: 'sticky', bottom: 0, bgcolor: 'background.paper', borderTop: 1, borderColor: 'divider', mt: 1.5, py: 1.25 }} aria-live="polite">
            {shown ? (
              <>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{shown.summaryLabel}</Typography>
                {shown.receipts.map((r) => (
                  <Typography key={r.key} variant="caption" component="div" color="text.secondary">
                    {r.label} · {r.statusLabel}
                  </Typography>
                ))}
                {(shown.reserves || []).map((r) => <Typography key={`${r.reservationId}|${r.ledgerKey}`} variant="caption" component="div" color="text.secondary">{r.message}</Typography>)}
                {shown.leftover.map((l) => <Typography key={l.transactionId} variant="caption" component="div" color="warning.main">{l.message}</Typography>)}
                {shown.errors.filter((e) => !refusalsInFields.has(e.field) && (!String(e.field || '').startsWith('pairs.') || !manual)).map((e) => (
                  <Typography key={`${e.code}-${e.field}`} variant="caption" component="div" color="error.main" role="alert">{e.message}</Typography>
                ))}
                {!manual && shown.pairs.length > 0 && (
                  <Button size="small" onClick={startManual} sx={{ textTransform: 'none', minHeight: 44 }}>Modifier la répartition</Button>
                )}
              </>
            ) : (preview.error
              ? (
                <Typography variant="caption" component="div" color="error.main" role="alert">
                  {preview.error.message || 'Calcul impossible.'}
                  {isRetryable(preview.error) && <Button size="small" onClick={preview.retry} sx={{ textTransform: 'none', minHeight: 44 }}>Réessayer</Button>}
                </Typography>
              )
              : <Typography variant="caption" color="text.secondary">{manualInvalid ? '—' : (needsRow && rowsTicked.length === 0 ? 'Choisir la ligne de la fiche à rattacher.' : 'Calcul de la répartition…')}</Typography>)}
            {manual && (
              <AmountPairFields
                pairs={manual.map((m) => ({ id: `${m.transactionId}|${m.reservationId}|${m.ledgerKey}`, label: nameOfPair(m), text: m.text }))}
                onChange={(i, text) => setManual((cur) => cur.map((x, j) => (j === i ? { ...x, text } : x)))}
                refusalFor={errorFor}
              />
            )}
          </Box>
        )}
      </FocusKeeper>
    </FormDialog>
  );
}
