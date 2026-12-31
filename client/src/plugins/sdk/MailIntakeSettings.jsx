/**
 * MailIntakeSettings — the settings card of a plugin that reads booking mails from the mailbox GuestFlow sends from
 * (specs/plugins/sdk-mail-intake-base.md §4.2): sender, frequency (when the plugin declares it), IMAP server and port, « Avancé », the auto-apply
 * switch, « Tester la connexion » and « Relever maintenant ». The plugin supplies its title, its intro, its three
 * API calls and the per-property field of its mapping. No Save of its own: the page's bar saves it through the ref.
 *
 * Props:
 *   plugin         id of the plugin whose settings are edited
 *   title?         card title (omitted: the plugin's own page already names it)
 *   intro          first sentence under the title; « Boîte lue : … » follows
 *   mappingKey?    the setting holding the JSON map { propertyId: value }, when the card edits one (none: the map is typed in the property sheet)
 *   getMailbox     () => Promise<{ user, host, lastRunAt, … }>
 *   testMailbox    () => Promise<{ ok, error }>
 *   runPass        () => Promise<pass summary>
 *   renderMapping? ({ map, setEntry(propertyId, value), properties, mailbox }) => node — the heading and the fields; an empty value removes the entry
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   save()   writes the draft;  reset()  drops it;  isDirty()
 */
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { Box, Button, Card, CardContent, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { api } from './coreApi';
import { displayDate } from '../../utils/formatters';
import { localIsoToday } from '../../utils/isoDay';

// The pass summary the server returns: { skipped } or { read, applied, needs_rent, proposed, pending, error, ignored }.
function describePass(r) {
  if (r.skipped) return r.skipped;
  const parts = [`${r.read || 0} nouveau(x) mail(s)`];
  const filled = (r.applied || 0) + (r.needs_rent || 0);
  if (filled) parts.push(`${filled} fiche(s) remplie(s)${r.needs_rent ? ` dont ${r.needs_rent} avec le loyer à choisir` : ''}`);
  if (r.proposed) parts.push(`${r.proposed} proposition(s) sur une fiche déjà modifiée`);
  if (r.pending) parts.push(`${r.pending} en attente de la fiche iCal`);
  if (r.error) parts.push(`${r.error} à vérifier`);
  return `${parts.join(', ')}.`;
}

// What the card says of the last pass: why it read nothing, else when it read (local day and hour).
function lastReadLine(mailbox) {
  if (!mailbox) return '';
  if (mailbox.lastOutcome) {
    const why = mailbox.lastOutcome.replace(/\.$/, '');
    return `Aucune relève : ${why.charAt(0).toLowerCase()}${why.slice(1)}.`;
  }
  if (!mailbox.lastRunAt) return '';
  const at = new Date(mailbox.lastRunAt);
  return `Dernière relève le ${displayDate(localIsoToday(at))} à ${at.toTimeString().slice(0, 5)}.`;
}

function MailIntakeSettings({ plugin, title, intro, mappingKey, getMailbox, testMailbox, runPass, renderMapping, onDirtyChange }, ref) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [properties, setProperties] = useState([]);
  const [mailbox, setMailbox] = useState(null);
  const [status, setStatus] = useState('');
  const [errors, setErrors] = useState({});
  // specs/platforms/mail-intake-on-ical-arrival.md rule 6 — only a plugin that still reads on a timer declares the period.
  const timed = Boolean(saved && 'pollEveryHours' in saved);
  const fields = useMemo(() => ['senderAddress', 'imapHost', 'imapPort', ...(timed ? ['pollEveryHours'] : []), ...(mappingKey ? [mappingKey] : []), 'autoApply', 'senderDomains', 'trustedAuthservId'], [mappingKey, timed]);

  useEffect(() => {
    api.getPluginSettings(plugin).then((s) => { setSaved(s); setDraft(s); }).catch(() => {});
    if (renderMapping) api.getProperties().then(setProperties).catch(() => {});
    getMailbox().then(setMailbox).catch(() => {});
  }, [plugin, getMailbox, renderMapping]);

  const dirty = useMemo(() => Boolean(saved && draft && fields.some((k) => String(saved[k] ?? '') !== String(draft[k] ?? ''))), [saved, draft, fields]);
  useEffect(() => { if (onDirtyChange) onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  useImperativeHandle(ref, () => ({
    isDirty: () => dirty,
    async save() {
      if (!dirty) return;
      try {
        const next = await api.savePluginSettings(plugin, Object.fromEntries(fields.map((k) => [k, draft[k]])));
        setSaved(next);
        setDraft(next);
        setErrors({});
      } catch (err) {
        setErrors(err.errors || {});
        throw err;
      }
    },
    reset: () => { setDraft(saved); setErrors({}); },
  }));

  if (!draft) return null;
  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const map = (() => { try { return JSON.parse((mappingKey && draft[mappingKey]) || '{}'); } catch { return {}; } })();
  const setEntry = (propertyId, value) => setDraft((d) => {
    const next = { ...map, [propertyId]: value };
    if (!next[propertyId]) delete next[propertyId];
    return { ...d, [mappingKey]: JSON.stringify(next) };
  });

  const act = async (label, call, describe) => {
    setStatus(`${label}…`);
    try { setStatus(describe(await call())); } catch (err) { setStatus(err.message || 'Échec'); }
  };

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Box>
            {title && <Typography variant="sectionHeader">{title}</Typography>}
            <Typography variant="body2" color="text.secondary" sx={{ mt: title ? 0.5 : 0 }}>
              {intro}{mailbox && !mailbox.hasPassword ? '' : ` Boîte lue : ${mailbox ? mailbox.user || '—' : '…'} (celle de l’envoi des e-mails), en lecture seule.`}
            </Typography>
          </Box>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Expéditeur des e-mails" value={draft.senderAddress || ''} onChange={set('senderAddress')} fullWidth />
            {timed && (
              <TextField
                label="Relève toutes les (heures)"
                type="number"
                slotProps={{ htmlInput: { min: 1, max: 24 } }}
                value={draft.pollEveryHours || ''}
                onChange={set('pollEveryHours')}
                error={Boolean(errors.pollEveryHours)}
                helperText={errors.pollEveryHours || ' '}
                sx={{ minWidth: { sm: 200 } }}
              />
            )}
          </Stack>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              label="Serveur IMAP"
              value={draft.imapHost || ''}
              onChange={set('imapHost')}
              error={Boolean(errors.imapHost)}
              helperText={errors.imapHost || `Vide : déduit du serveur d’envoi.${mailbox && mailbox.host ? ` Utilisé : ${mailbox.host}.` : ''}`}
              fullWidth
            />
            <TextField label="Port IMAP" type="number" value={draft.imapPort || ''} onChange={set('imapPort')} helperText=" " sx={{ minWidth: { sm: 140 } }} />
          </Stack>

          <Box>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Avancé</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Domaines d’envoi acceptés" value={draft.senderDomains || ''} onChange={set('senderDomains')} helperText="Vide : celui de l’expéditeur." fullWidth />
              <TextField label="Serveur de réception" value={draft.trustedAuthservId || ''} onChange={set('trustedAuthservId')} helperText="Vérification automatique : Gmail, courrier reçu directement (ni transfert, ni relève d’autres comptes)." fullWidth />
            </Stack>
          </Box>

          {renderMapping && (
            <Box>
              {renderMapping({ map, setEntry, properties, mailbox })}
              {errors[mappingKey] && <Typography variant="body2" color="error">{errors[mappingKey]}</Typography>}
            </Box>
          )}

          <FormControlLabel
            control={<Switch checked={String(draft.autoApply) !== '0'} onChange={(e) => setDraft((d) => ({ ...d, autoApply: e.target.checked ? '1' : '0' }))} />}
            label="Remplir seul une fiche iCal encore intacte"
          />

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
            <Button variant="outlined" sx={{ minHeight: 44 }} onClick={() => act('Connexion', testMailbox, (r) => (r.ok ? 'Connexion réussie.' : `Échec : ${r.error}`))}>
              Tester la connexion
            </Button>
            <Button variant="outlined" sx={{ minHeight: 44 }} onClick={() => act('Relève', runPass, describePass)}>
              Relever maintenant
            </Button>
            <Typography variant="body2" color={!status && mailbox && mailbox.lastOutcome ? 'warning.main' : 'text.secondary'} sx={{ flex: 1 }}>
              {status || lastReadLine(mailbox)}
            </Typography>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}

export default forwardRef(MailIntakeSettings);
