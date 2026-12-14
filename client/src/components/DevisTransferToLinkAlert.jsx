/**
 * DevisTransferToLinkAlert — home card « Virement à rattacher à un devis »: a bank credit that names an open devis and that nothing converted by itself
 * (specs/payments/quote-full-or-installments.md rules 18-19). Every word comes from the server — the devis, the amount, the reason, the choice the amount
 * makes; « Confirmer » runs the reconciliation's own confirmation (the devis becomes the reservation, the credit its payment), « Ouvrir le devis » opens
 * the devis. A refusal of the server is shown on the row, nothing is converted. Renders nothing when the list is empty or the fetch fails.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Divider, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router';
import { dashboardApi } from '../services/dashboardApi';
import { paymentsApi } from '../services/paymentsApi';
import AttentionCard from './AttentionCard';
import { devisPath } from '../utils/devisPath';

const rowKey = (alert) => `${alert.creditId}:${alert.devisId}`;

export default function DevisTransferToLinkAlert({ attention }) {
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState([]);
  const [busy, setBusy] = useState(null);
  const [errors, setErrors] = useState({});

  const refresh = useCallback(async () => {
    try {
      const payload = await dashboardApi.getDevisTransfersToLink();
      setAlerts(Array.isArray(payload?.alerts) ? payload.alerts : []);
    } catch {
      setAlerts([]);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const confirm = async (alert) => {
    setBusy(rowKey(alert));
    setErrors((prev) => ({ ...prev, [rowKey(alert)]: null }));
    try {
      await paymentsApi.confirmDevisTransfer(alert.creditId, { devisId: alert.devisId, choice: alert.choice });
      await refresh();
    } catch (err) {
      setErrors((prev) => ({ ...prev, [rowKey(alert)]: err?.message || 'Le devis n’a pas pu être confirmé.' }));
    } finally {
      setBusy(null);
    }
  };

  if (alerts.length === 0) return null;

  return (
    <AttentionCard attention={attention}>
      <Stack divider={<Divider flexItem />} spacing={1}>
        {alerts.map((alert) => (
          <Box key={rowKey(alert)} sx={{ py: 0.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, minWidth: 0, overflowWrap: 'anywhere' }}>
                {`Devis ${alert.devisNumber}${alert.clientName ? ` — ${alert.clientName}` : ''}`}
              </Typography>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{alert.amountLabel}</Typography>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {alert.reason}
              {alert.counterparty ? ` · ${alert.counterparty}` : ''}
            </Typography>
            {alert.choiceLabel && <Typography variant="caption" color="text.secondary">{alert.choiceLabel}</Typography>}
            {errors[rowKey(alert)] && <Alert severity="warning" sx={{ mt: 1 }}>{errors[rowKey(alert)]}</Alert>}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
              {alert.canConfirm && (
                <Button
                  size="small"
                  variant="contained"
                  disabled={busy === rowKey(alert)}
                  onClick={() => confirm(alert)}
                  aria-label={`Confirmer le devis ${alert.devisNumber}`}
                  sx={{ minHeight: 44, minWidth: 64, textTransform: 'none' }}
                >
                  Confirmer
                </Button>
              )}
              {alert.canOpenDevis && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => navigate(devisPath({ id: alert.devisId, status: 'draft' }))}
                  aria-label={`Ouvrir le devis ${alert.devisNumber}`}
                  sx={{ minHeight: 44, minWidth: 64, textTransform: 'none' }}
                >
                  Ouvrir le devis
                </Button>
              )}
            </Stack>
          </Box>
        ))}
      </Stack>
    </AttentionCard>
  );
}
