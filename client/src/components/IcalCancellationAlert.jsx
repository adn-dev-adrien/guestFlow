/**
 * IcalCancellationAlert — Dashboard approval card for iCal reservations whose UID has
 * fallen out of every source feed (specs/platforms/ical-cancellation-approval.md §6.1).
 *
 * Self-contained: fetches its own list on mount + on every route change, then renders one
 * `AttentionCard` listing every pending cancellation. Each card offers three actions:
 *   - "Supprimer" (color="error") → asks whether the platform owes an indemnity for the cancelled
 *                                   stay (specs/payments/cancellation-compensation.md §3.2), then deletes
 *                                   the reservation server-side + ack, recording the compensation
 *                                   in the same transaction when one is declared.
 *   - "Voir la fiche"             → opens the reservation page without acknowledging.
 *   - ✕ (top-right)               → ignores the proposal; the reservation stays.
 *
 * Optimistic UI: rejecting removes the row immediately, then the POST is fired; on server error the
 * row is re-inserted at its original position. Approving waits for the dialog + the POST, because
 * the compensation must be persisted before the card disappears.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Typography, Divider, Stack } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { dashboardApi } from '../services/dashboardApi';
import AttentionCard from './AttentionCard';
import ReservationProposalRow from './ReservationProposalRow';
import CancellationCompensationDialog from './CancellationCompensationDialog';
import { useToast } from './DialogProvider';
import { displayDateShort, relativeFromNow } from '../utils/formatters';

export default function IcalCancellationAlert({ attention }) {
  const { showSuccess, showError } = useToast();
  const [alerts, setAlerts] = useState([]);
  const [busyId, setBusyId] = useState(null);
  // The alert being approved, i.e. the one whose compensation question is on screen.
  const [pendingApproval, setPendingApproval] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const payload = await dashboardApi.getIcalCancellationAlert();
      setAlerts(Array.isArray(payload?.alerts) ? payload.alerts : []);
    } catch {
      setAlerts([]);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // Step 1 — open the « indemnité attendue ? » question. Nothing is deleted yet.
  const handleApprove = useCallback((alert) => {
    if (!alert.reservationExists) return;
    setPendingApproval(alert);
  }, []);

  // Step 2 — the operator answered: `compensation` is null (no indemnity) or the declared block.
  // The row leaves the list only once the server confirmed, since the compensation is created in
  // the same transaction as the deletion.
  const handleApprovalSubmit = useCallback(async (compensation) => {
    const alert = pendingApproval;
    if (!alert) return;
    setBusyId(alert.id);
    try {
      await dashboardApi.approveIcalCancellation(alert.id, compensation);
      setAlerts((rows) => rows.filter((r) => r.id !== alert.id));
      setPendingApproval(null);
      showSuccess(compensation
        ? 'Réservation supprimée — indemnité en attente de versement.'
        : 'Réservation supprimée.');
      // The pending-compensation alert lives in a sibling component; a single event keeps them in
      // sync without lifting this self-contained state into the Dashboard.
      if (compensation) window.dispatchEvent(new CustomEvent('guestflow:compensations-changed'));
    } catch (err) {
      showError(err.message || 'Suppression impossible.');
    } finally {
      setBusyId(null);
    }
  }, [pendingApproval, showSuccess, showError]);

  const handleReject = useCallback(async (alert) => {
    const previous = alerts;
    setBusyId(alert.id);
    setAlerts((rows) => rows.filter((r) => r.id !== alert.id));
    try {
      await dashboardApi.rejectIcalCancellation(alert.id);
    } catch {
      setAlerts(previous);
    } finally {
      setBusyId(null);
    }
  }, [alerts]);

  if (alerts.length === 0) return null;

  return (
    <>
    <AttentionCard attention={attention}>
      <Stack divider={<Divider flexItem />} spacing={1.5}>
        {alerts.map((alert) => (
          <ReservationProposalRow
            key={alert.id}
            alert={alert}
            dismissLabel="Ignorer cette annulation"
            busy={busyId === alert.id}
            onDismiss={() => handleReject(alert)}
            onAction={() => handleApprove(alert)}
            actionLabel="Supprimer"
            actionColor="error"
            actionIcon={<DeleteIcon />}
          >
            <Typography variant="body2" color="text.secondary">
              Du <strong>{displayDateShort(alert.startDate)}</strong> au <strong>{displayDateShort(alert.endDate)}</strong>
              {alert.sourceName ? <> · Source : <strong>{alert.sourceName}</strong></> : null}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Détecté {relativeFromNow(alert.detectedAt)}
            </Typography>
          </ReservationProposalRow>
        ))}
      </Stack>
    </AttentionCard>
    <CancellationCompensationDialog
      open={Boolean(pendingApproval)}
      mode="ask"
      busy={busyId === (pendingApproval && pendingApproval.id)}
      context={pendingApproval ? {
        clientName: pendingApproval.clientName,
        propertyName: pendingApproval.propertyName,
        platform: pendingApproval.sourceName,
        startDate: pendingApproval.startDate,
        endDate: pendingApproval.endDate,
      } : {}}
      onClose={() => setPendingApproval(null)}
      onSubmit={handleApprovalSubmit}
    />
    </>
  );
}
