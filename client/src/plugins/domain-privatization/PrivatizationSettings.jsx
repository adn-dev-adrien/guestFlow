/**
 * PrivatizationSettings — the « Privatisation » card of Paramètres › Intégrations
 * (specs/reservations/domain-privatization.md rule 20): the payment schedule of a privatization fiche — the deposit
 * percent, the days before arrival the deposit is due, the days before arrival the balance is due. Defaults 30 %, 7, 30.
 * No Save of its own: the page's bar saves it through the ref; the server validates the values.
 *
 * Props:
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   save()   writes the draft;  reset()  drops it
 */
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { Card, CardContent, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { api } from '../sdk';
import { PLUGIN_ID } from './constants';

const FIELDS = [
  { key: 'depositPercent', label: 'Acompte', unit: '%', help: 'Part du total demandée à la confirmation.' },
  { key: 'depositDueDays', label: 'Échéance de l\'acompte', unit: 'jours', help: 'Jours après la confirmation.' },
  { key: 'balanceDaysBefore', label: 'Échéance du solde', unit: 'jours', help: 'Jours avant l\'arrivée.' },
];

const toDraft = (settings) => Object.fromEntries(FIELDS.map(({ key }) => [key, String(settings[key] ?? '')]));

function PrivatizationSettings({ onDirtyChange }, ref) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState({});
  const [errors, setErrors] = useState({});

  useEffect(() => {
    api.getPluginSettings(PLUGIN_ID).then((settings) => { setSaved(settings); setDraft(toDraft(settings)); }).catch(() => {});
  }, []);

  const dirty = useMemo(() => Boolean(saved) && FIELDS.some(({ key }) => String(saved[key] ?? '') !== draft[key]), [saved, draft]);
  useEffect(() => { if (onDirtyChange) onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  useImperativeHandle(ref, () => ({
    isDirty: () => dirty,
    async save() {
      if (!dirty) return;
      try {
        const next = await api.savePluginSettings(PLUGIN_ID, draft);
        setSaved(next);
        setDraft(toDraft(next));
        setErrors({});
      } catch (err) {
        setErrors(err.errors || {});
        throw err;
      }
    },
    reset: () => { if (saved) setDraft(toDraft(saved)); setErrors({}); },
  }), [dirty, draft, saved]);

  if (!saved) return null;

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 }, display: 'grid', gap: 1.5 }}>
        <Typography variant="sectionHeader">Privatisation du domaine</Typography>
        <Typography variant="body2" color="text.secondary">Échéancier d'une fiche de privatisation : il ne dépend d'aucun logement en particulier.</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          {FIELDS.map(({ key, label, unit, help }) => (
            <TextField
              key={key}
              label={label}
              value={draft[key] ?? ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}
              error={Boolean(errors[key])}
              helperText={errors[key] || help}
              fullWidth
              slotProps={{ htmlInput: { inputMode: 'numeric' }, input: { endAdornment: <InputAdornment position="end">{unit}</InputAdornment> } }}
            />
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}

export default forwardRef(PrivatizationSettings);
