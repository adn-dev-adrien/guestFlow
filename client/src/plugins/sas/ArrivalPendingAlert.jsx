/**
 * ArrivalPendingAlert — « En attente » on the home (specs/sas/arrival-sas-rework.md rule 38): every stay in progress whose caution or arrival complement is
 * still pending, one line each (« Résa 1287 · Martin — Caution 500 € »), with the actions that settle it without opening the fiche — « Reçue » ·
 * « Pas de caution » for a caution, « CB / Chèque » · « Liquide » · « En fin de séjour » for a complement. A line leaves as soon as it is settled,
 * whatever the path. The words and the figures are the server's; the line opens the fiche.
 *
 * Props (slot `dashboard.alerts`): `attention` — the server's summary of the subject.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { api, AttentionCard, withFrom } from '../sdk';

const call = (path, options) => api.pluginRequest(path, options);

export default function ArrivalPendingAlert({ attention }) {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const body = await call('/sas/pending');
      setItems(body.items || []);
    } catch {
      setItems(null);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const settle = async (line, mode) => {
    setBusy(`${line.key}:${mode}`);
    setError('');
    try {
      const body = await call(`/reservations/${line.reservationId}/pending/settle`, { method: 'POST', body: { item: line.item, mode } });
      setItems(body.items || []);
    } catch (err) {
      setError((err && err.message) || 'Action impossible.');
    } finally {
      setBusy(null);
    }
  };

  if (!items || !items.length) return null;
  return (
    <AttentionCard attention={attention}>
      <Stack spacing={1.25} divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>
        {error ? <Typography variant="body2" color="error" role="alert">{error}</Typography> : null}
        {items.map((line) => (
          <Stack key={line.key} direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ alignItems: { md: 'center' }, justifyContent: 'space-between' }}>
            <Typography
              component={RouterLink}
              to={withFrom(`/reservations/${line.reservationId}`, '/')}
              variant="body2"
              sx={{ color: 'inherit', textDecoration: 'none', minHeight: 44, display: 'flex', alignItems: 'center', overflowWrap: 'anywhere' }}
            >
              <strong>{`Résa ${line.reservationNumber || line.reservationId}${line.client ? ` · ${line.client}` : ''}`}</strong>
              {/* A flex row drops a leading space: the one before the dash is non-breaking. */}
              {`\u00a0— ${line.text}`}
            </Typography>
            <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
              {line.actions.map((action) => (
                <Button
                  key={action.mode}
                  size="small"
                  variant="text"
                  disabled={Boolean(busy)}
                  onClick={() => settle(line, action.mode)}
                  sx={{ minHeight: 44, textTransform: 'none' }}
                >
                  {action.label}
                </Button>
              ))}
            </Stack>
          </Stack>
        ))}
      </Stack>
    </AttentionCard>
  );
}
