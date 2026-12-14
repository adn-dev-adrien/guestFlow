/**
 * ReconciliationLine — one expected receipt, as the fiche's card and the page's mobile cards draw it:
 * what the fiche expects, what the account shows (confirmed or proposed), the state, the wording of the
 * gap and the actions (specs/accounting/qonto-bank-reconciliation.md rules 25–26). Everything is the server's; the
 * line only draws it and forwards the clicks.
 *
 * Props:
 *   item        the server's receipt item (`state`, `stateLabel`, `tone`, `fixText`, `bank`, `proposal`…)
 *   busy        boolean — a write on this line is in flight
 *   blocked?    string — why a write is refused right now (unsaved fiche); disables the actions
 *   onConfirm, onDiscard, onUndo   (item) => void
 *   onDeclarePenalty?  (item) => void — « Déclarer une pénalité de … » on a platform credit below the payout
 *   onShares?   (item) => void — a grouped payout whose shares are typed (« Répartir et confirmer »)
 *   showReservation?  boolean — name the client and the platform (the page; the fiche knows its stay)
 *   onOpen?           (path) => void — the whole card opens `item.reservation.opens` (the page); the fiche's own card passes none
 */
import React, { useEffect, useState } from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { api, PlatformChip, StatusBadge, TransactionRef, useToast } from '../sdk';
import { money, CONFIDENCE_STATUS, coveredLabel, openRowProps, OPENABLE_ROW_SX } from './reconciliationShared';

/**
 * BankRefs — the identifiers of a bank credit (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 12): the
 * Qonto transaction reference, the Mollie settlement (« lot ») and, when a Mollie token read it, the Mollie payment.
 * Draws nothing for a credit that carries none.
 */
export function BankRefs({ refs }) {
  if (!refs || !(refs.qonto || refs.mollieSettlement || refs.molliePayment)) return null;
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, mt: 0.25 }}>
      <TransactionRef label="Qonto" value={refs.qonto} />
      <TransactionRef label="Lot Mollie" value={refs.mollieSettlement} />
      <TransactionRef label="Paiement Mollie" value={refs.molliePayment} />
    </Box>
  );
}

const STATEMENT_CHIPS = {
  attached: () => ({ status: 'success', label: 'Relevé joint' }),
  pending: () => ({ status: 'neutral', label: 'Relevé en attente' }),
  mismatch: (s) => ({ status: 'warning', label: s.gapCents == null ? 'À revoir : écart' : `À revoir : écart de ${money(Math.abs(s.gapCents))}` }),
  failed: () => ({ status: 'warning', label: 'À revoir : envoi impossible' }),
  reauth: () => ({ status: 'warning', label: 'Reconnecter Qonto' }),
};

const STATEMENT_BUTTON_SX = { minHeight: 44, textTransform: 'none', width: { xs: '100%', sm: 'auto' } };

// Its own component: the toast hook is only needed once a retry is on offer.
function RetryStatementButton({ transactionId, onRetried }) {
  const { showError } = useToast();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      const answer = await api.retryMollieStatement(transactionId);
      if (answer && answer.statement) onRetried(answer.statement);
    } catch (err) {
      showError((err && err.message) || 'Réessai impossible.');
    } finally {
      setBusy(false);
    }
  };
  return <Button size="small" onClick={retry} disabled={busy} sx={STATEMENT_BUTTON_SX}>Réessayer</Button>;
}

/**
 * MollieStatementState — the state of the statement written for a Mollie credit and joined to it in Qonto
 * (specs/accounting/mollie-settlement-receipts.md rules 10-11): a chip (colour = state only), « Voir le relevé » (the PDF, in a new
 * tab) and, when it can be tried again, « Réessayer ». Draws nothing for a credit without a statement. The retry answers
 * with the new state, which replaces the one the page gave.
 */
export function MollieStatementState({ side }) {
  const [fresh, setFresh] = useState(null);
  const given = side && side.statement;
  const givenKey = given ? JSON.stringify(given) : '';
  useEffect(() => { setFresh(null); }, [givenKey]);
  const statement = fresh || given;
  if (!statement || !STATEMENT_CHIPS[statement.state]) return null;
  const chip = STATEMENT_CHIPS[statement.state](statement);
  const canRetry = ['failed', 'reauth', 'mismatch'].includes(statement.state);
  return (
    <Box data-testid="mollie-statement" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mt: 0.5 }}>
      <StatusBadge status={chip.status} label={chip.label} wrap />
      <Button component="a" size="small" href={api.mollieStatementUrl(side.transactionId)} target="_blank" rel="noopener" sx={STATEMENT_BUTTON_SX}>Voir le relevé</Button>
      {canRetry && <RetryStatementButton transactionId={side.transactionId} onRetried={setFresh} />}
    </Box>
  );
}

const BANK_ROW_SX = { display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'baseline', mt: 0.75, fontSize: 13 };

function BankRow({ label, side, amountCents, auto = false, alsoCovers = [] }) {
  return (
    <>
    <Box sx={BANK_ROW_SX}>
      <Typography component="span" variant="caption" color="text.secondary" sx={{ minWidth: { sm: 120 } }}>{label}</Typography>
      <Typography component="span" variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {money(amountCents != null ? amountCents : side.amountCents)}
      </Typography>
      <Typography component="span" variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
        {side.counterparty}{side.reference ? ` · « ${side.reference} »` : ''}
        {alsoCovers.length > 0 && ` · couvre aussi ${alsoCovers.map((c) => coveredLabel(c)).join(', ')}`}
      </Typography>
      {auto && <Chip size="small" variant="outlined" label="auto" />}
    </Box>
    <BankRefs refs={side.refs} />
    <MollieStatementState side={side} />
    </>
  );
}

/**
 * BankCell — « Sur le compte » of the page's table: the confirmed transfers (with their « auto » badge and the stays
 * they also covered) or the proposed ones (several credits of a split, the other stays of a group). Same wording as the
 * mobile cards, drawn from the same server fields.
 */
export function BankCell({ item }) {
  const { proposal } = item;
  if (item.bank.length === 0 && !proposal) return '—';
  return (
    <Box>
      {item.bank.map((b) => (
        <Box key={b.transactionId} sx={{ mb: 0.5 }}>
          <Typography component="span" variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{b.dateLabel} · {money(b.allocatedCents)}</Typography>
          {b.auto && <Chip size="small" variant="outlined" label="auto" sx={{ ml: 0.75, height: 20 }} />}
          <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
            {b.counterparty}
            {(b.alsoCovers || []).length > 0 && ` · couvre aussi ${b.alsoCovers.map((c) => coveredLabel(c)).join(', ')}`}
          </Typography>
          <BankRefs refs={b.refs} />
          <MollieStatementState side={b} />
        </Box>
      ))}
      {item.bank.length === 0 && proposal && (
        <>
          {(proposal.parts || [proposal.bank]).map((part) => (
            <Box key={part.transactionId} sx={{ mb: 0.5 }}>
              <Typography variant="caption" color="text.secondary">proposé · </Typography>
              <Typography component="span" variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{part.dateLabel} · {money(part.amountCents)}</Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>{part.counterparty}</Typography>
            </Box>
          ))}
          {proposal.alsoCovers.length > 0 && (
            <Typography variant="caption" color="text.secondary" component="div">
              Versement groupé · couvre aussi {proposal.alsoCovers.map((c) => coveredLabel(c)).join(', ')}
            </Typography>
          )}
        </>
      )}
    </Box>
  );
}

export default function ReconciliationLine({ item, busy = false, blocked = '', onConfirm, onDiscard, onUndo, onShares, onDeclarePenalty, showReservation = false, onOpen }) {
  const { proposal } = item;
  const disabled = busy || Boolean(blocked);
  const buttonSx = { minHeight: 44, textTransform: 'none', width: { xs: '100%', sm: 'auto' } };
  const opens = onOpen ? item.reservation.opens : null;
  const number = showReservation && item.reservation.number ? item.reservation.number : null;
  return (
    <Box
      sx={{ py: 1.5, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 }, ...(opens ? { ...OPENABLE_ROW_SX, px: 1, mx: -1, borderRadius: 1 } : {}) }}
      data-testid={`line-${item.key}`}
      {...openRowProps(opens, onOpen, `Ouvrir ${item.clientHeading || item.label}`)}
    >
      <Stack direction="row" gap={1} sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="div" variant="body2" sx={{ fontWeight: 600 }}>
            {number && <span style={{ fontVariantNumeric: 'tabular-nums' }}>{number} · </span>}
            {showReservation && item.clientHeading && `${item.clientHeading} · `}{item.label}
            {showReservation && <PlatformChip platform={item.reservation.platform} sx={{ ml: 1 }} />}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {item.expectedWording} <span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(item.expectedCents)}</span>
            {item.expectedDateLabel ? ` · ${item.paid ? 'reçu' : 'attendu'} le ${item.expectedDateLabel}` : ''}
          </Typography>
        </Box>
        <StatusBadge status={item.tone} label={item.stateLabel} />
      </Stack>

      {item.bank.map((b) => (
        <BankRow key={b.transactionId} label={`Sur le compte le ${b.dateLabel}`} side={b} amountCents={b.allocatedCents} auto={b.auto} alsoCovers={b.alsoCovers} />
      ))}

      {proposal && (
        <>
          {proposal.parts
            ? proposal.parts.map((part) => <BankRow key={part.transactionId} label={`Proposé · ${part.dateLabel}`} side={part} />)
            : <BankRow label={`Proposé · ${proposal.bank.dateLabel}`} side={proposal.bank} />}
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
            <StatusBadge status={CONFIDENCE_STATUS[proposal.confidence] || 'neutral'} label={proposal.confidenceLabel} />
            {' '}{proposal.reason}
            {proposal.alsoCovers.length > 0 && ` · couvre aussi ${proposal.alsoCovers.map((c) => coveredLabel(c)).join(', ')}`}
          </Typography>
        </>
      )}

      {item.alternatives.length > 0 && (
        <Box component="details" sx={{ mt: 0.5, fontSize: 13 }}>
          <Box component="summary" sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 600, minHeight: 32, display: 'flex', alignItems: 'center' }}>
            {item.alternatives.length} autre{item.alternatives.length > 1 ? 's' : ''} virement{item.alternatives.length > 1 ? 's' : ''} possible{item.alternatives.length > 1 ? 's' : ''}
          </Box>
          <Box component="ul" sx={{ m: 0, pl: 2.5, color: 'text.secondary' }}>
            {item.alternatives.map((a) => (
              <li key={a.proposalId}>{a.bank.dateLabel} · {money(a.bank.amountCents)} · {a.bank.counterparty}</li>
            ))}
          </Box>
        </Box>
      )}

      {item.fixText && (
        <Box sx={{ mt: 1, px: 1.25, py: 1, borderRadius: 1.25, fontSize: 13, bgcolor: item.tone === 'error' ? 'error.soft' : item.tone === 'info' ? 'info.soft' : 'warning.soft', color: item.tone === 'error' ? 'error.text' : item.tone === 'info' ? 'info.text' : 'warning.text' }}>
          {item.fixText}
        </Box>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} sx={{ mt: 1.25 }} data-row-actions>
        {proposal && (
          <>
            <Button variant="contained" disabled={disabled} onClick={() => (proposal.needsShares ? onShares(item) : onConfirm(item))} sx={buttonSx}>
              {proposal.needsShares ? 'Répartir et confirmer' : 'Confirmer'}
            </Button>
            <Button variant="text" color="inherit" disabled={disabled} onClick={() => onDiscard(item)} sx={buttonSx}>Écarter</Button>
          </>
        )}
        {item.canUndo && <Button variant="text" color="inherit" disabled={disabled} onClick={() => onUndo(item)} sx={buttonSx}>Défaire</Button>}
        {onDeclarePenalty && item.declarePenalty && (
          <Button variant="outlined" disabled={disabled} onClick={() => onDeclarePenalty(item)} sx={buttonSx}>
            Déclarer une pénalité de {money(item.declarePenalty.amountCents)}
          </Button>
        )}
      </Stack>
      {blocked && proposal && <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>{blocked}</Typography>}
    </Box>
  );
}
