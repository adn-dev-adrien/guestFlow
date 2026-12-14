/**
 * CancellationCompensationsSection — the card of the « Indemnités d'annulation » page
 * (specs/payments/cancellation-compensation.md §6.3, specs/plugins/plugins-phase-2-hosts.md rule 21).
 *
 * Two lists in one card: the compensations BANKED in the selected month (they carry the month's
 * journal entries) and, month-independent, the ones still PENDING — they have no accounting date
 * yet, so hiding them behind a month picker would make them invisible.
 *
 * Read-only for the accountant role (`canEdit=false`): the server refuses their writes anyway, and
 * showing dead buttons would be a lie. Amounts, totals and the « En retard » flag all arrive
 * computed from the server.
 *
 * Props: month (1-12), year, canEdit. The page's « Ajouter » opens the create dialog through the
 * ref: `ref.current.openCreate()`.
 */
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Box, Card, CardContent, Stack, Typography, Button, TableCell, TableRow, Link,
} from '@mui/material';
import { Link as RouterLink } from 'react-router';
import EditIcon from '@mui/icons-material/Edit';
import PaymentsIcon from '@mui/icons-material/Payments';
import LockOpenIcon from '@mui/icons-material/LockOpen';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import { financeApi } from '../services/financeApi';
import ResponsiveTable from './ResponsiveTable';
import StatusBadge from './StatusBadge';
import PlatformChip from './PlatformChip';
import LoadingState from './LoadingState';
import ErrorAlert from './ErrorAlert';
import CancellationCompensationDialog from './CancellationCompensationDialog';
import { useAppDialogs, useToast } from './DialogProvider';
import { displayDate, displayDateShort, formatCurrency } from '../utils/formatters';
import { MONTH_LABELS } from '../constants/months';

const CancellationCompensationsSection = forwardRef(function CancellationCompensationsSection({ month, year, canEdit = false }, ref) {
  const { confirm } = useAppDialogs();
  const { showSuccess, showError } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null); // { mode, compensation }

  // A slow answer for a month already left must not replace the month on screen.
  const latestRequest = useRef(0);

  const refresh = useCallback(async () => {
    latestRequest.current += 1;
    const mine = latestRequest.current;
    setLoading(true);
    try {
      const result = await financeApi.getCancellationCompensations(month, year);
      if (mine !== latestRequest.current) return;
      setData(result);
      setLoadFailed(false);
    } catch {
      if (mine !== latestRequest.current) return;
      setData(null);
      setLoadFailed(true);
    } finally {
      if (mine === latestRequest.current) setLoading(false);
    }
  }, [month, year]);

  useEffect(() => { refresh(); }, [refresh]);

  useImperativeHandle(ref, () => ({
    openCreate: () => setDialog({ mode: 'create', compensation: null }),
  }), []);

  const handleSubmit = useCallback(async (payload) => {
    if (!dialog) return;
    const { mode, compensation } = dialog;
    setBusy(true);
    try {
      if (mode === 'create') {
        await financeApi.createCancellationCompensation(payload);
        showSuccess('Indemnité ajoutée.');
      } else if (mode === 'receive') {
        await financeApi.receiveCancellationCompensation(compensation.id, payload);
        showSuccess('Indemnité encaissée.');
      } else {
        await financeApi.updateCancellationCompensation(compensation.id, { ...compensation, ...payload });
        showSuccess('Indemnité mise à jour.');
      }
      setDialog(null);
      await refresh();
      window.dispatchEvent(new CustomEvent('guestflow:compensations-changed'));
    } catch (err) {
      showError(err.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  }, [dialog, refresh, showSuccess, showError]);

  // specs/payments/reservation-refunds.md rule 48 — refunds reduce a kept acompte in the journal only: re-receiving it lower
  // would count the reduction twice.
  const handleReopen = useCallback(async (compensation) => {
    const refunded = Number(compensation.indemnityRefundedTtc || 0);
    const ok = await confirm({
      title: "Rouvrir cette indemnité ?",
      message: `Elle repasse en attente. Un mois déjà transmis au comptable est à renvoyer.${refunded > 0
        ? ` Déjà réduite de ${formatCurrency(refunded)} par des remboursements : la ré-encaisser au même montant.`
        : ''}`,
      confirmLabel: 'Rouvrir',
      confirmColor: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await financeApi.reopenCancellationCompensation(compensation.id);
      await refresh();
      window.dispatchEvent(new CustomEvent('guestflow:compensations-changed'));
    } catch (err) {
      showError(err.message || 'Réouverture impossible.');
    } finally {
      setBusy(false);
    }
  }, [confirm, refresh, showError]);

  // An indemnity that will never be paid; a banked one is locked (reopen it first).
  const handleDelete = useCallback(async (compensation) => {
    const ok = await confirm({
      title: 'Supprimer cette indemnité ?',
      message: "Elle n'a jamais été versée : elle disparaît de la liste des indemnités attendues.",
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await financeApi.deleteCancellationCompensation(compensation.id);
      showSuccess('Indemnité supprimée.');
      await refresh();
      window.dispatchEvent(new CustomEvent('guestflow:compensations-changed'));
    } catch (err) {
      showError(err.message || 'Suppression impossible.');
    } finally {
      setBusy(false);
    }
  }, [confirm, refresh, showSuccess, showError]);

  const received = data?.received || [];
  const pending = data?.pending || [];

  const clientCell = (c) => c.clientName || `Indemnité #${c.id}`;
  // specs/payments/payment-schedule-and-cancellation.md §3.6 rule 33 — an indemnity is either what a platform
  // pays back, or an acompte we already held and kept after cancelling for non-payment. The two are
  // the same accounting object but not the same story, so the card says which one it is and, for the
  // retained acompte, links to the stay it came from.
  const originBadge = (c) => (c.origin === 'retained_deposit'
    ? (
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <StatusBadge status="neutral" label="Acompte conservé" />
        {c.reservationId ? (
          <Link component={RouterLink} to={`/reservations/${c.reservationId}`} variant="caption">
            voir le séjour
          </Link>
        ) : null}
      </Stack>
    )
    : null);
  const stayCell = (c) => (c.startDate && c.endDate
    ? `${displayDateShort(c.startDate)} → ${displayDateShort(c.endDate)}`
    : '—');

  return (
    <Card variant="outlined" sx={{ mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Ce qu&apos;une plateforme verse pour un séjour annulé, ou l&apos;acompte conservé faute de
          règlement. Comptabilisée au mois du versement, modifiable tant qu&apos;elle n&apos;est pas
          encaissée.
        </Typography>

        {loading ? <LoadingState py={2} /> : loadFailed ? (
          <ErrorAlert message="Impossible de charger les indemnités." onRetry={refresh} />
        ) : (
          <Stack spacing={3}>
            <Box>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', mb: 1, flexWrap: 'wrap' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  Encaissées en {MONTH_LABELS[month - 1].toLowerCase()} {year}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Total : <strong>{formatCurrency(data?.totals?.receivedInMonth || 0)}</strong>
                </Typography>
              </Stack>
              <ResponsiveTable
                items={received}
                getKey={(c) => c.id}
                emptyText="Aucune indemnité encaissée ce mois-ci."
                head={(
                  <TableRow>
                    <TableCell>Versement</TableCell>
                    <TableCell>Logement</TableCell>
                    <TableCell>Client</TableCell>
                    <TableCell>Plateforme</TableCell>
                    <TableCell>Séjour annulé</TableCell>
                    <TableCell align="right">Montant</TableCell>
                    {canEdit && <TableCell align="right" sx={{ width: 120 }} />}
                  </TableRow>
                )}
                renderRow={(c) => (
                  <TableRow key={c.id}>
                    <TableCell>{displayDate(c.receivedDate)}</TableCell>
                    <TableCell>{c.propertyName || '—'}</TableCell>
                    <TableCell>
                      {clientCell(c)}
                      {originBadge(c)}
                    </TableCell>
                    <TableCell><PlatformChip platform={c.platform} /></TableCell>
                    <TableCell sx={{ color: 'text.secondary' }}>{stayCell(c)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {formatCurrency(c.receivedAmount)}
                    </TableCell>
                    {canEdit && (
                      <TableCell align="right">
                        <Button size="small" startIcon={<LockOpenIcon />} disabled={busy} onClick={() => handleReopen(c)}>
                          Rouvrir
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                )}
                renderMobileCard={(c) => (
                  <Stack spacing={0.5}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{clientCell(c)}</Typography>
                    {originBadge(c)}
                    <Typography variant="body2" color="text.secondary">
                      {displayDate(c.receivedDate)} · {c.propertyName || '—'} · {c.platform || '—'}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">Séjour annulé : {stayCell(c)}</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatCurrency(c.receivedAmount)}</Typography>
                    {canEdit && (
                      <Button size="small" startIcon={<LockOpenIcon />} disabled={busy} onClick={() => handleReopen(c)} sx={{ alignSelf: 'flex-start' }}>
                        Rouvrir
                      </Button>
                    )}
                  </Stack>
                )}
              />
            </Box>

            <Box>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', mb: 1, flexWrap: 'wrap' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>En attente de versement</Typography>
                <Typography variant="body2" color="text.secondary">
                  Attendu : <strong>{formatCurrency(data?.totals?.pendingExpected || 0)}</strong> — hors comptabilité
                  tant que l&apos;argent n&apos;est pas arrivé.
                </Typography>
              </Stack>
              <ResponsiveTable
                items={pending}
                getKey={(c) => c.id}
                emptyText="Aucune indemnité en attente."
                head={(
                  <TableRow>
                    <TableCell>Prévu le</TableCell>
                    <TableCell>Logement</TableCell>
                    <TableCell>Client</TableCell>
                    <TableCell>Plateforme</TableCell>
                    <TableCell>Séjour annulé</TableCell>
                    <TableCell align="right">Attendu</TableCell>
                    {canEdit && <TableCell align="right" sx={{ width: 300 }} />}
                  </TableRow>
                )}
                renderRow={(c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <span>{c.expectedDate ? displayDate(c.expectedDate) : '—'}</span>
                        {c.overdue && <StatusBadge status="warning" label="En retard" />}
                      </Stack>
                    </TableCell>
                    <TableCell>{c.propertyName || '—'}</TableCell>
                    <TableCell>{clientCell(c)}</TableCell>
                    <TableCell><PlatformChip platform={c.platform} /></TableCell>
                    <TableCell sx={{ color: 'text.secondary' }}>{stayCell(c)}</TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {formatCurrency(c.expectedAmount)}
                    </TableCell>
                    {canEdit && (
                      <TableCell align="right">
                        {/* Stacked: three actions side by side pushed the table past the page width. */}
                        <Stack spacing={0.5} sx={{ alignItems: 'flex-end' }}>
                          <Button size="small" startIcon={<PaymentsIcon />} disabled={busy} onClick={() => setDialog({ mode: 'receive', compensation: c })}>
                            Encaisser
                          </Button>
                          <Button size="small" startIcon={<EditIcon />} disabled={busy} onClick={() => setDialog({ mode: 'edit', compensation: c })}>
                            Modifier
                          </Button>
                          <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} disabled={busy} onClick={() => handleDelete(c)}>
                            Supprimer
                          </Button>
                        </Stack>
                      </TableCell>
                    )}
                  </TableRow>
                )}
                renderMobileCard={(c) => (
                  <Stack spacing={0.5}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{clientCell(c)}</Typography>
                      {c.overdue && <StatusBadge status="warning" label="En retard" />}
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {c.propertyName || '—'} · {c.platform || '—'} · séjour {stayCell(c)}
                    </Typography>
                    <Typography variant="body2">
                      Attendu : <strong>{formatCurrency(c.expectedAmount)}</strong>
                      {c.expectedDate ? ` · prévu le ${displayDateShort(c.expectedDate)}` : ''}
                    </Typography>
                    {canEdit && (
                      <Stack direction="row" sx={{ pt: 0.5, gap: 1, flexWrap: 'wrap' }}>
                        <Button size="small" startIcon={<PaymentsIcon />} disabled={busy} onClick={() => setDialog({ mode: 'receive', compensation: c })}>
                          Encaisser
                        </Button>
                        <Button size="small" startIcon={<EditIcon />} disabled={busy} onClick={() => setDialog({ mode: 'edit', compensation: c })}>
                          Modifier
                        </Button>
                        <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} disabled={busy} onClick={() => handleDelete(c)}>
                          Supprimer
                        </Button>
                      </Stack>
                    )}
                  </Stack>
                )}
              />
            </Box>
          </Stack>
        )}
      </CardContent>

      <CancellationCompensationDialog
        open={Boolean(dialog)}
        mode={dialog ? dialog.mode : 'edit'}
        busy={busy}
        context={dialog?.compensation || {}}
        onClose={() => setDialog(null)}
        onSubmit={handleSubmit}
      />
    </Card>
  );
});

export default CancellationCompensationsSection;
