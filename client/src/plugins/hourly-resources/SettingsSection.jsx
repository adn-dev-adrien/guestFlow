/**
 * SettingsSection — the « Ressources à l'heure » card of Paramètres › Intégrations
 * (specs/resources/resource-ignition-and-session-push.md rule 15): the evening time the ignition push leaves when a resource
 * must be lit before 08:00 the next morning. The VAT rate of a sale outside a stay is typed on the catalogue, not here
 * (specs/settings/settings-fewer-fields.md rule 18).
 * No Save of its own: the page's bar saves it through the ref; the server validates the value.
 *
 * Props:
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   save()   writes the draft;  reset()  drops it
 */
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { Card, CardContent, Typography } from '@mui/material';
import { api, TimeField } from '../sdk';

const PLUGIN = 'hourly-resources';

const KEYS = ['ignitionReminderTime'];
const draftOf = (settings) => Object.fromEntries(KEYS.map((key) => [key, String((settings && settings[key]) ?? '')]));

function SettingsSection({ onDirtyChange }, ref) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(() => draftOf(null));
  const [errors, setErrors] = useState({});

  useEffect(() => {
    api.getPluginSettings(PLUGIN).then((s) => { setSaved(s); setDraft(draftOf(s)); }).catch(() => {});
  }, []);

  const dirty = useMemo(() => Boolean(saved) && KEYS.some((key) => String(saved[key] ?? '') !== draft[key]), [saved, draft]);
  useEffect(() => { if (onDirtyChange) onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  useImperativeHandle(ref, () => ({
    isDirty: () => dirty,
    async save() {
      if (!dirty) return;
      try {
        const next = await api.savePluginSettings(PLUGIN, draft);
        setSaved(next);
        setDraft(draftOf(next));
        setErrors({});
      } catch (err) {
        setErrors(err.errors || { ignitionReminderTime: err.message || '' });
        throw err;
      }
    },
    reset: () => { if (saved) setDraft(draftOf(saved)); setErrors({}); },
  }), [dirty, draft, saved]);

  const change = (key) => (e) => setDraft((current) => ({ ...current, [key]: e.target.value }));

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 }, display: 'grid', gap: 1.5 }}>
        <Typography variant="h6">Ressources à l'heure</Typography>
        <TimeField
          label="Heure du rappel d’allumage la veille"
          value={draft.ignitionReminderTime}
          onChange={change('ignitionReminderTime')}
          error={Boolean(errors.ignitionReminderTime)}
          helperText={errors.ignitionReminderTime || 'Quand une ressource doit être allumée avant 08:00, la notification part la veille à cette heure.'}
          sx={{ maxWidth: { sm: 320 } }}
        />
      </CardContent>
    </Card>
  );
}

export default forwardRef(SettingsSection);
