/**
 * PropertyIdentifierInput — the field of a plugin's per-property identifier in the property sheet, tab « Plateformes & iCal »
 * (specs/plugins/plugins-list-detail.md rule 16): the Booking establishment number, the Airbnb listing, the Gîtes de France gîte. It reads
 * and writes `GET`/`PUT <base>/properties/<propertyId>/identifier` (the plugin's `ctx.propertyIdentifier`) and saves on
 * its own row, like the iCal address of the same tab: « Enregistrer » shows while the text differs from the stored one.
 *
 * Props:
 *   propertyId   number|string   the property of the sheet
 *   base         string          the plugin's route prefix under /api (`/booking-intake`)
 *   label        string          the field's label
 *   sanitize?    (text) => text  keeps what may be typed (digits only for a number)
 *   inputMode?   string          the phone keyboard
 *   placeholder? string | (answer) => string   hint while empty; the function reads the server's answer (`detected`…)
 *   helperText?  string
 *   disabled?    boolean         the user may not manage the property
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Stack, TextField } from '@mui/material';
import { api } from './coreApi';
import { useToast } from '../../components/DialogProvider';

export default function PropertyIdentifierInput({
  propertyId, base, label, sanitize = (text) => text, inputMode, placeholder, helperText, disabled = false,
}) {
  const { showSuccess } = useToast();
  const path = `${base}/properties/${propertyId}/identifier`;
  const [answer, setAnswer] = useState(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.pluginRequest(path).then((r) => { setAnswer(r); setDraft(r.value || ''); }).catch(() => {}), [path]);
  useEffect(() => { load(); }, [load]);

  if (!answer) return null;
  const dirty = draft !== (answer.value || '');

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const next = await api.pluginRequest(path, { method: 'PUT', body: { value: draft.trim() } });
      setAnswer(next);
      setDraft(next.value || '');
      showSuccess('Identifiant enregistré.');
    } catch (err) {
      setError(err.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'flex-start' } }}>
      <TextField
        size="small"
        label={label}
        value={draft}
        onChange={(e) => { setDraft(sanitize(e.target.value)); setError(''); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && dirty && !busy) save(); }}
        placeholder={typeof placeholder === 'function' ? placeholder(answer) : placeholder}
        error={Boolean(error)}
        helperText={error || helperText}
        disabled={disabled || busy}
        // shrink: the label stays above the box, like its neighbours in the property sheet
        slotProps={{ htmlInput: inputMode ? { inputMode } : undefined, inputLabel: { shrink: true } }}
        sx={{ flex: 1, maxWidth: { sm: 480 } }}
        fullWidth
      />
      {dirty && (
        <Button variant="outlined" onClick={save} disabled={disabled || busy} sx={{ minHeight: 44 }}>Enregistrer</Button>
      )}
    </Stack>
  );
}
