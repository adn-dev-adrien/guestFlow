/**
 * ExtraSalesPanel — what the stay sold, with « Ajouter un produit » and the moment of each unpaid line (specs/pricing/pricing-components.md §3 rules 27, 31, 37).
 *
 * Props: `reservationId` (a saved stay), `articles` (`[{ articleRef, label }]`), `locked` (no sale: a closed stay, or a started stay whose
 * mid-stay window the server closed), `heldReason` (a string while the fiche has unsaved edits: the writes are held, read-only, with this
 * reason — a write re-reads the fiche, which would drop the typed edits), `initialDetail` (the `saleDetail` the fiche already read; when
 * given, the panel does not ask for it again), `onChanged()` (called after every write the server accepted, so the fiche re-reads the new line),
 * `onWriting(busy)` (true while a moment write is on its way, false once it is answered: the fiche holds its form meanwhile —
 * specs/pricing/pricing-components.md rule 101 reading loop t16 — and `onChanged()` is called before the false, so no gap opens).
 * Renders the server's `saleDetail`; every change goes through the server, which answers the new payload.
 * specs/reservations/reservation-fiche-declutter.md rule 20 — folded on one line (the number of lines, what remains to pay — the server's `totals.dueCents` —
 * and « Ajouter un produit »); « Détail » unfolds the lines, a sale just added unfolds them by itself, and an error or a refusal is always in view.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Stack, Tooltip, Typography } from '@mui/material';
import FoldToggle from './FoldToggle';
import AddIcon from '@mui/icons-material/Add';
import { reservationsApi } from '../services/reservationsApi';
import { formatCents } from '../utils/formatters';
import SaleDetailList from './SaleDetailList';
import AddProductDialog from './AddProductDialog';
import ErrorAlert from './ErrorAlert';
import { EXTRA_SALES_PANEL_TEXTS as TEXTS } from '../constants/extraSale';

export default function ExtraSalesPanel({ reservationId, articles = [], locked = false, heldReason = null, initialDetail, onChanged, onWriting }) {
  const [detail, setDetail] = useState(initialDetail || null);
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState(false);
  const [busyRef, setBusyRef] = useState(null);
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(() => {
    setLoadFailed(false);
    return reservationsApi.getSaleDetail(reservationId).then(setDetail).catch(() => { setDetail(null); setLoadFailed(true); });
  }, [reservationId]);
  // The fiche's own read is the first payload (rule 31: no second request); the panel reads alone only without it.
  useEffect(() => {
    if (!reservationId) return;
    if (initialDetail) { setDetail(initialDetail); setLoadFailed(false); } else load();
  }, [reservationId, initialDetail, load]);

  const changeMoment = async (line, collectAt) => {
    setBusyRef(line.ref);
    setError('');
    if (onWriting) onWriting(true);
    try {
      const result = await reservationsApi.patchExtraLine(reservationId, line.ref, { collectAt });
      setDetail(result.saleDetail);
      if (onChanged) onChanged();
    } catch (err) {
      setError((err && err.message) || TEXTS.changeRefused);
    } finally {
      setBusyRef(null);
      if (onWriting) onWriting(false);
    }
  };

  if (!reservationId) return null;
  const held = Boolean(heldReason);
  return (
    <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 1 }}>
        <Typography variant="subsectionHeader">{TEXTS.title}</Typography>
        {!locked && (
          <Tooltip title={held ? heldReason : ''}>
            <span>
              <Button
                variant="outlined"
                size="small"
                startIcon={<AddIcon />}
                onClick={held ? undefined : () => setOpen(true)}
                aria-disabled={held || undefined}
                aria-describedby={held ? 'extra-sales-held' : undefined}
                sx={{ minHeight: 44, ...(held ? { opacity: 0.38, cursor: 'default' } : {}) }}
              >
                {TEXTS.add}
              </Button>
            </span>
          </Tooltip>
        )}
      </Stack>
      {!locked && held && (
        <Typography id="extra-sales-held" variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>{heldReason}</Typography>
      )}
      {error && <ErrorAlert message={error} sx={{ mb: 1 }} />}
      {loadFailed && <ErrorAlert message={TEXTS.loadFailed} onRetry={load} sx={{ mb: 1 }} />}
      {detail && Array.isArray(detail.lines) && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', mb: lines ? 1 : 0 }}>
          <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {`${detail.lines.length} ligne${detail.lines.length > 1 ? 's' : ''} · reste à payer ${formatCents(detail.totals?.dueCents || 0)}`}
          </Typography>
          {detail.lines.length > 0 && <FoldToggle expanded={lines} onToggle={() => setLines((v) => !v)}>{lines ? 'Masquer le détail' : 'Détail'}</FoldToggle>}
        </Stack>
      )}
      {lines && <SaleDetailList detail={detail} onChangeMoment={locked ? undefined : changeMoment} heldReason={held ? heldReason : null} busyRef={busyRef} />}
      <AddProductDialog open={open} onClose={() => setOpen(false)} reservationId={reservationId} articles={articles} onSold={(next) => { setDetail(next); setLines(true); if (onChanged) onChanged(); }} />
    </Box>
  );
}
