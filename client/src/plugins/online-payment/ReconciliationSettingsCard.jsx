/**
 * ReconciliationSettingsCard — « Rapprochement bancaire » of Paiements en ligne
 * (specs/accounting/qonto-bank-reconciliation.md rule 23): bank account, start date, the recognition patterns of
 * each platform, the acquirer's fee and the card fee. Saved through the plugin's generic settings
 * (`PUT /api/plugins/online-payment/settings`); the server validates and words a refusal. The start date is
 * hinted against the server's day (rule 48), unless it is the one loaded.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { api, DateField, dateWindowMessage, useServerToday, useToast } from '../sdk/ui';

const PLUGIN = 'online-payment';
const parse = (raw, fallback) => { try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } };

// The fixed fee is typed in euros and stored in cents (rule 12); an unreadable amount goes to the server as null, which refuses it.
const eurosToCents = (text) => {
  const clean = String(text).trim().replace(',', '.');
  return clean === '' ? 0 : /^\d+(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
};

export default function ReconciliationSettingsCard({ connected }) {
  const { showError, showSuccess } = useToast();
  const [form, setForm] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [storedStartDate, setStoredStartDate] = useState('');
  const today = useServerToday();

  const load = useCallback(async () => {
    try {
      const s = await api.getPluginSettings(PLUGIN);
      const fee = parse(s.reconciliationAcquiringFee, null);
      setStoredStartDate(s.reconciliationStartDate || '');
      setForm({
        bankAccountId: s.reconciliationBankAccountId || '',
        startDate: s.reconciliationStartDate || '',
        patterns: Object.entries(parse(s.reconciliationPlatformPatterns, {})).map(([platform, list]) => `${platform}: ${list.join(', ')}`).join('\n'),
        feePercent: fee ? String(fee.percent) : '',
        feeFixed: fee ? String(Number(fee.fixedCents) / 100).replace('.', ',') : '',
        cardFeePercent: s.reconciliationCardFeePercent || '',
        autoConfirm: s.reconciliationAutoConfirm !== '0',
        reservePercent: s.mollieReservePercent || '',
        reserveHoldDays: s.mollieReserveHoldDays || '',
        reserveSince: s.mollieReserveSince || '',
        cardOnSiteSince: s.mollieCardOnSiteSince || '',
      });
    } catch { setForm(null); }
  }, []);

  useEffect(() => { if (connected) load(); }, [connected, load]);
  useEffect(() => {
    if (!connected) return;
    api.getReconciliationBankAccounts().then(setAccounts).catch(() => setAccounts([]));
  }, [connected]);

  if (!connected || !form) return null;
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setReserve = (key, errorKey) => (e) => {
    set(key)(e);
    setErrors((er) => ({ ...er, [errorKey]: undefined }));
  };
  const changeStartDate = (e) => {
    set('startDate')(e);
    setErrors((er) => ({ ...er, reconciliationStartDate: undefined }));
  };
  const startDateHint = form.startDate !== storedStartDate ? dateWindowMessage(form.startDate, today || undefined) : '';

  const save = async () => {
    const patterns = {};
    form.patterns.split('\n').map((l) => l.trim()).filter(Boolean).forEach((line) => {
      const at = line.indexOf(':');
      if (at > 0) patterns[line.slice(0, at).trim()] = line.slice(at + 1).split(',').map((p) => p.trim()).filter(Boolean);
    });
    setSaving(true);
    try {
      await api.savePluginSettings(PLUGIN, {
        reconciliationBankAccountId: form.bankAccountId,
        reconciliationStartDate: form.startDate,
        reconciliationPlatformPatterns: Object.keys(patterns).length ? JSON.stringify(patterns) : '',
        reconciliationAcquiringFee: form.feePercent === '' && form.feeFixed === '' ? '' : JSON.stringify({ percent: Number(form.feePercent || 0), fixedCents: eurosToCents(form.feeFixed) }),
        reconciliationCardFeePercent: form.cardFeePercent,
        reconciliationAutoConfirm: form.autoConfirm ? '1' : '0',
        mollieReservePercent: form.reservePercent,
        mollieReserveHoldDays: form.reserveHoldDays,
        mollieReserveSince: form.reserveSince,
        mollieCardOnSiteSince: form.cardOnSiteSince,
      });
      setErrors({});
      setStoredStartDate(form.startDate);
      showSuccess('Réglages du rapprochement enregistrés.');
    } catch (err) {
      setErrors(err && err.errors ? err.errors : {});
      showError((err && err.message) || 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card variant="outlined">
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Typography variant="sectionHeader">Rapprochement bancaire</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Compte lu, date de mise en service et reconnaissance des virements.</Typography>
        <Stack spacing={3}>
          <TextField select label="Compte bancaire" value={form.bankAccountId} onChange={set('bankAccountId')} error={Boolean(errors.reconciliationBankAccountId)} helperText={errors.reconciliationBankAccountId || 'Le compte principal par défaut.'}>
            {form.bankAccountId && !accounts.some((a) => a.id === form.bankAccountId) && <MenuItem value={form.bankAccountId}>Compte choisi</MenuItem>}
            {accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}{a.main ? ' (principal)' : ''}</MenuItem>)}
          </TextField>
          <DateField
            label="Mise en service" value={form.startDate} onChange={changeStartDate}
            error={Boolean(errors.reconciliationStartDate || startDateHint)}
            helperText={errors.reconciliationStartDate || startDateHint || 'Les séjours qui partent avant cette date ne sont pas rapprochés.'}
          />
          <TextField
            multiline minRows={3} label="Motifs de reconnaissance" value={form.patterns} onChange={set('patterns')}
            error={Boolean(errors.reconciliationPlatformPatterns)}
            helperText={errors.reconciliationPlatformPatterns || 'Une plateforme par ligne : « Booking: booking.com ». Vide : motifs d\'origine.'}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 2 }}>
            <TextField label="Frais du prestataire (%)" value={form.feePercent} onChange={set('feePercent')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} error={Boolean(errors.reconciliationAcquiringFee)} helperText={errors.reconciliationAcquiringFee || ' '} />
            <TextField label="Frais fixes (€)" value={form.feeFixed} onChange={set('feeFixed')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} error={Boolean(errors.reconciliationAcquiringFee)} />
            <TextField label="Frais de carte (%)" value={form.cardFeePercent} onChange={set('cardFeePercent')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} error={Boolean(errors.reconciliationCardFeePercent)} helperText={errors.reconciliationCardFeePercent || ' '} />
          </Box>
          <Box>
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Retenue Mollie</Typography>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1.5 }}>
              Mollie garde une part de chaque paiement par carte, puis la verse après quelques semaines. Un changement vaut pour les paiements suivants : les retenues déjà calculées gardent leurs valeurs.
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
              <TextField
                label="Part retenue (%)" value={form.reservePercent} onChange={setReserve('reservePercent', 'mollieReservePercent')}
                slotProps={{ htmlInput: { inputMode: 'decimal' } }} error={Boolean(errors.mollieReservePercent)}
                helperText={errors.mollieReservePercent || '0 désactive la retenue.'}
              />
              <TextField
                label="Durée de la retenue (jours)" value={form.reserveHoldDays} onChange={setReserve('reserveHoldDays', 'mollieReserveHoldDays')}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }} error={Boolean(errors.mollieReserveHoldDays)}
                helperText={errors.mollieReserveHoldDays || ' '}
              />
              <DateField
                label="Retenue appliquée depuis" value={form.reserveSince} onChange={setReserve('reserveSince', 'mollieReserveSince')}
                error={Boolean(errors.mollieReserveSince)}
                helperText={errors.mollieReserveSince || 'Vide : la date de mise en service.'}
              />
              <DateField
                label="CB sur place via Mollie depuis" value={form.cardOnSiteSince} onChange={setReserve('cardOnSiteSince', 'mollieCardOnSiteSince')}
                error={Boolean(errors.mollieCardOnSiteSince)}
                helperText={errors.mollieCardOnSiteSince || 'Vide : désactivé.'}
              />
            </Box>
          </Box>
          <Box>
            <FormControlLabel
              control={<Switch checked={form.autoConfirm} onChange={(e) => setForm((f) => ({ ...f, autoConfirm: e.target.checked }))} />}
              label="Confirmer automatiquement les correspondances sûres"
            />
            <Typography variant="caption" color="text.secondary" component="div">
              Après chaque lecture du compte, un virement sûr (montant exact, une seule fiche) est rapproché sans clic. « Défaire » reste possible.
            </Typography>
          </Box>
          <Box><Button variant="contained" onClick={save} disabled={saving} sx={{ minHeight: 44, textTransform: 'none' }}>Enregistrer</Button></Box>
        </Stack>
      </CardContent>
    </Card>
  );
}
