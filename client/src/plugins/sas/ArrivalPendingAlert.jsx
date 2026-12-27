/**
 * ArrivalPendingAlert — « En attente » on the home (specs/sas/arrival-sas-rework.md rule 38): every stay in progress whose caution or arrival complement is
 * still pending, one line each (« Résa 1287 · Martin — Caution 500 € »), with the actions that settle it without opening the fiche — « Reçue » ·
 * « Pas de caution » for a caution, « CB » · « Chèque » · « Liquide » · « En fin de séjour » for a complement. A line leaves as soon as it is settled,
 * whatever the path. « Chèque » first opens its planned bank date under the line (specs/payments/cheque-planned-bank-date.md rules 1, 3). The words and the figures are the server's; the line opens the fiche.
 *
 * Props (slot `dashboard.alerts`): `attention` — the server's summary of the subject.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import {
  api, AttentionCard, withFrom, ChequeDateField, chequeDateOf, isChequeDateRefusal, isChequeNumberRefusal,
} from '../sdk';

const call = (path, options) => api.pluginRequest(path, options);

export default function ArrivalPendingAlert({ attention }) {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  // What the server recorded otherwise than asked (a cheque without its date): said even once the line is gone.
  const [warning, setWarning] = useState('');
  // The line whose « Chèque » is open, its planned date (null while untouched: today) and the server's refusal of it.
  const [cheque, setCheque] = useState(null);

  const load = useCallback(async () => {
    try {
      const body = await call('/sas/pending');
      setItems(body.items || []);
    } catch {
      setItems(null);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const settle = async (line, mode, extra = {}) => {
    setBusy(`${line.key}:${mode}`);
    setError('');
    setWarning('');
    setCheque((open) => (open ? { ...open, error: '', numberError: '' } : open));
    try {
      const body = await call(`/reservations/${line.reservationId}/pending/settle`, { method: 'POST', body: { item: line.item, mode, ...extra } });
      setItems(body.items || []);
      setWarning(body.warning?.message || '');
      setCheque(null);
    } catch (err) {
      if (mode === 'cheque' && isChequeDateRefusal(err)) setCheque((open) => (open ? { ...open, error: err.message } : open));
      else if (mode === 'cheque' && isChequeNumberRefusal(err)) setCheque((open) => (open ? { ...open, numberError: err.message } : open));
      else setError((err && err.message) || 'Action impossible.');
    } finally {
      setBusy(null);
    }
  };

  if (!items?.length && !warning) return null;
  return (
    <AttentionCard attention={attention}>
      <Stack spacing={1.25} divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>
        {warning ? <Alert severity="warning">{warning}</Alert> : null}
        {error ? <Typography variant="body2" color="error" role="alert">{error}</Typography> : null}
        {(items || []).map((line) => (
          <Box key={line.key}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ alignItems: { md: 'center' }, justifyContent: 'space-between' }}>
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
                    aria-pressed={action.mode === 'cheque' ? cheque?.key === line.key : undefined}
                    onClick={() => {
                      if (action.mode === 'cheque') { setCheque(cheque?.key === line.key ? null : { key: line.key, date: null, error: '', number: '', numberError: '' }); return; }
                      setCheque(null);
                      settle(line, action.mode);
                    }}
                    sx={{ minHeight: 44, textTransform: 'none', ...(action.mode === 'cheque' && cheque?.key === line.key ? { bgcolor: 'action.selected' } : {}) }}
                  >
                    {action.label}
                  </Button>
                ))}
              </Stack>
            </Stack>
            {cheque?.key === line.key && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5, alignItems: { sm: 'flex-start' }, justifyContent: { md: 'flex-end' } }}>
                <ChequeDateField
                  value={cheque.date} error={cheque.error} disabled={Boolean(busy)} autoFocus onChange={(date) => setCheque({ ...cheque, date })}
                  number={cheque.number} numberError={cheque.numberError} onNumberChange={(number) => setCheque({ ...cheque, number })}
                />
                <Button
                  variant="outlined"
                  disabled={Boolean(busy) || !chequeDateOf(cheque.date)}
                  onClick={() => settle(line, 'cheque', { plannedBankDate: chequeDateOf(cheque.date), ...(cheque.number ? { chequeNumber: cheque.number } : {}) })}
                  sx={{ minHeight: 44, textTransform: 'none' }}
                >
                  Encaisser le chèque
                </Button>
              </Stack>
            )}
          </Box>
        ))}
      </Stack>
    </AttentionCard>
  );
}
