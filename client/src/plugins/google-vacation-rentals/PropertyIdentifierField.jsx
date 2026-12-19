/**
 * PropertyIdentifierField — the Google code and the website page of a property, in the property sheet
 * (specs/plugins/plugins-list-detail.md rules 16, 18, slot `property.platforms`). « Publier sur Google » stays on the
 * plugin's page. Saves on its own row. Props: propertyId, canManage.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Button, Stack, TextField } from '@mui/material';
import { api, useToast } from '../sdk';

const HOTEL_CODE_RE = /^[a-z0-9-]{3,40}$/;

export default function PropertyIdentifierField({ propertyId, canManage = true }) {
  const { showSuccess } = useToast();
  const path = `/google-vacation-rentals/properties/${propertyId}/identifier`;
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState({ hotelCode: '', slug: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.pluginRequest(path).then((r) => { setSaved(r.value); setDraft(r.value); }).catch(() => {}), [path]);
  useEffect(() => { load(); }, [load]);

  if (!saved) return null;
  const dirty = draft.hotelCode !== saved.hotelCode || draft.slug !== saved.slug;
  const codeError = draft.hotelCode && !HOTEL_CODE_RE.test(draft.hotelCode) ? 'Lettres minuscules, chiffres et tirets, 3 à 40 caractères.' : '';

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const next = await api.pluginRequest(path, { method: 'PUT', body: { value: draft } });
      setSaved(next.value);
      setDraft(next.value);
      showSuccess('Identifiants Google enregistrés.');
    } catch (err) {
      setError(err.message || 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  };

  const onEnter = (e) => { if (e.key === 'Enter' && dirty && !busy && !codeError) save(); };

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'flex-start' } }}>
      <TextField
        size="small"
        label="Code Google"
        value={draft.hotelCode}
        onChange={(e) => { setDraft((d) => ({ ...d, hotelCode: e.target.value.trim() })); setError(''); }}
        error={Boolean(codeError || error)}
        helperText={codeError || error || ' '}
        onKeyDown={onEnter}
        disabled={!canManage || busy}
        // shrink: the label stays above the box, like its neighbours in the property sheet
        slotProps={{ inputLabel: { shrink: true } }}
        fullWidth
      />
      <TextField
        size="small"
        label="Page du site (Google)"
        value={draft.slug}
        onChange={(e) => { setDraft((d) => ({ ...d, slug: e.target.value.trim() })); setError(''); }}
        helperText=" "
        onKeyDown={onEnter}
        disabled={!canManage || busy}
        // shrink: the label stays above the box, like its neighbours in the property sheet
        slotProps={{ inputLabel: { shrink: true } }}
        fullWidth
      />
      {dirty && (
        <Button variant="outlined" onClick={save} disabled={!canManage || busy || Boolean(codeError)} sx={{ minHeight: 44 }}>Enregistrer</Button>
      )}
    </Stack>
  );
}
