/**
 * GroupedListingsCard — « Annonces groupées » of Paramètres › Plateformes (specs/platforms/grouped-platform-listings.md rule 3, §6).
 * One block per listing: name, property chips (the lead marked « principal »), capacity, export link (copy, regenerate), one
 * calendar line per configured platform (the property tab's `PlatformCalendarLine`), « Ajouter une plateforme », Modifier / Supprimer.
 * Everything shown (capacity, upcoming stays, export URL) is the server's; a refusal is shown as the server words it.
 *
 * Props: canManage (default true)
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, Stack, TextField, MenuItem, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import { calendarApi } from '../services/calendarApi';
import { useToast } from './DialogProvider';
import ConfirmDialog from './ConfirmDialog';
import EmptyState from './EmptyState';
import ErrorAlert from './ErrorAlert';
import IconAction from './IconAction';
import LoadingState from './LoadingState';
import PlatformCalendarLine from './PlatformCalendarLine';
import GroupedListingDialog from './GroupedListingDialog';
import { formatPlatformLabel, normalizePlatformKey } from '../constants/platforms';

const TOO_FEW = 'Moins de deux logements : cette annonce ne bloque plus rien.';

function AddPlatformRow({ listing, platformNames, onAdd, onCancel }) {
  const taken = new Set((listing.sources || []).map((s) => s.platformKey));
  const choices = platformNames.filter((n) => !taken.has(normalizePlatformKey(n)));
  const [name, setName] = useState(choices[0] || '');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { await onAdd(normalizePlatformKey(name), url.trim()); } finally { setBusy(false); }
  };
  return (
    <Box sx={{ display: 'flex', gap: 1, flexDirection: { xs: 'column', sm: 'row' }, mt: 1 }}>
      <TextField select size="small" label="Plateforme" value={name} onChange={(e) => setName(e.target.value)} sx={{ minWidth: 180 }}>
        {choices.map((n) => <MenuItem key={n} value={n}>{formatPlatformLabel(n)}</MenuItem>)}
      </TextField>
      <TextField size="small" fullWidth label="URL iCal" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
      <Button variant="contained" onClick={submit} disabled={busy || !name || !/^https?:\/\//i.test(url.trim())}>Ajouter</Button>
      <Button onClick={onCancel} disabled={busy}>Annuler</Button>
    </Box>
  );
}

export default function GroupedListingsCard({ canManage = true }) {
  const { showSuccess, showError } = useToast();
  const [listings, setListings] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [platformNames, setPlatformNames] = useState([]);
  const [dialog, setDialog] = useState(null); // { listing } | { listing: null }
  const [toDelete, setToDelete] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [toRegenerate, setToRegenerate] = useState(null);
  const [addingFor, setAddingFor] = useState(null);
  const [busyKey, setBusyKey] = useState(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      setListings(await calendarApi.getIcalListings());
    } catch {
      setLoadError(true);
      setListings([]);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    calendarApi.getPlatformSettings().then((r) => setPlatformNames((r.platforms || []).map((p) => p.name))).catch(() => setPlatformNames([]));
  }, []);

  const run = async (key, action, message) => {
    setBusyKey(key);
    try {
      await action();
      await load();
      if (message) showSuccess(message);
    } catch (err) {
      showError((err && err.message) || 'Action impossible.');
    } finally {
      setBusyKey(null);
    }
  };

  const copy = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      showSuccess('Lien copié.');
    } catch {
      showError('Copie impossible.');
    }
  };

  const confirmDelete = async () => {
    try {
      await calendarApi.deleteIcalListing(toDelete.id);
      setToDelete(null);
      showSuccess('Annonce supprimée.');
      await load();
    } catch (err) {
      setDeleteError((err && err.message) || 'Suppression impossible.');
    }
  };

  const confirmRegenerate = async () => {
    const listing = toRegenerate;
    setToRegenerate(null);
    await run(`token-${listing.id}`, () => calendarApi.regenerateIcalListingToken(listing.id), 'Nouveau lien créé : l’ancien ne fonctionne plus.');
  };

  const sourceHandlers = (listing, row) => {
    const key = `${listing.id}-${row.platformKey}`;
    const save = (changes) => calendarApi.saveIcalListingSource(listing.id, row.platformKey, {
      url: row.url || '',
      touristTaxCollection: row.touristTaxCollection,
      feedMarksStaysClosed: Boolean(row.feedMarksStaysClosed),
      disabled: Boolean(row.disabled),
      ...changes,
    });
    return {
      busy: busyKey === key,
      onSave: (c) => run(key, () => save(c), 'Calendrier enregistré.'),
      onSync: () => run(key, () => calendarApi.syncIcalListingSource(listing.id, row.platformKey), 'Calendrier synchronisé.'),
      onToggleDisabled: () => run(key, () => save({ disabled: !row.disabled })),
      onRemove: () => run(key, () => calendarApi.deleteIcalListingSource(listing.id, row.platformKey), 'Calendrier retiré.'),
    };
  };

  return (
    <Box sx={{ mt: 3 }} data-testid="grouped-listings">
      <Typography variant="sectionHeader" component="h2" sx={{ mb: 1.5 }}>Annonces groupées</Typography>
      {loadError && <ErrorAlert message="Impossible de charger les annonces groupées." onRetry={load} sx={{ mb: 2 }} />}
      {listings === null && <LoadingState label="Chargement des annonces…" />}
      {listings && listings.length === 0 && !loadError && <EmptyState message="Aucune annonce groupée." py={3} />}
      {(listings || []).map((l) => (
        <Card key={l.id} variant="outlined" sx={{ mb: 1.5 }} data-testid={`listing-${l.id}`}>
          <CardContent>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{l.name}</Typography>
              <Chip size="small" label={`${l.capacity.guests} personnes`} />
            </Box>
            <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 1 }}>
              {l.properties.map((p) => (
                <Chip key={p.id} size="small" variant="outlined" color={p.id === l.leadPropertyId ? 'primary' : 'default'} label={p.id === l.leadPropertyId ? `${p.name} · principal` : p.name} />
              ))}
            </Box>
            {l.properties.length < 2 && <Typography variant="body2" color="warning.main" sx={{ mt: 1 }}>{TOO_FEW}</Typography>}

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 1.5, borderTop: '1px solid', borderColor: 'divider', pt: 1.5 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mr: 0.5 }}>Lien d’export</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all', flex: 1 }}>{l.exportUrl}</Typography>
              <IconAction size="small" label="Copier le lien" onClick={() => copy(l.exportUrl)}><ContentCopyIcon fontSize="small" /></IconAction>
              <IconAction size="small" label="Régénérer le lien" onClick={() => setToRegenerate(l)} disabled={!canManage}><AutorenewIcon fontSize="small" /></IconAction>
            </Box>

            {(l.sources || []).map((row) => {
              const h = sourceHandlers(l, row);
              return <PlatformCalendarLine key={row.platformKey} row={row} canManage={canManage} {...h} />;
            })}

            <Box sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1.5 }}>
              {addingFor === l.id ? (
                <AddPlatformRow
                  listing={l}
                  platformNames={platformNames}
                  onCancel={() => setAddingFor(null)}
                  onAdd={async (key, url) => {
                    await run(`${l.id}-${key}`, () => calendarApi.saveIcalListingSource(l.id, key, { url, feedMarksStaysClosed: false, disabled: false }), 'Calendrier ajouté.');
                    setAddingFor(null);
                  }}
                />
              ) : (
                <Button startIcon={<AddIcon />} onClick={() => setAddingFor(l.id)} disabled={!canManage}>Ajouter une plateforme</Button>
              )}
            </Box>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5, justifyContent: 'flex-end', '& .MuiButton-root': { minHeight: { xs: 44, sm: 'auto' } } }}>
              <Button variant="outlined" onClick={() => setDialog({ listing: l })} disabled={!canManage}>Modifier</Button>
              <Button variant="outlined" color="error" onClick={() => { setDeleteError(''); setToDelete(l); }} disabled={!canManage}>Supprimer</Button>
            </Stack>
          </CardContent>
        </Card>
      ))}
      <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setDialog({ listing: null })} disabled={!canManage} sx={{ minHeight: 44 }}>
        Nouvelle annonce groupée
      </Button>

      {dialog && (
        <GroupedListingDialog
          open
          listing={dialog.listing}
          onClose={() => setDialog(null)}
          onSaved={async () => { setDialog(null); await load(); showSuccess('Annonce enregistrée.'); }}
        />
      )}
      <ConfirmDialog
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        onConfirm={confirmDelete}
        title="Supprimer l’annonce groupée"
        message={toDelete ? `Supprimer « ${toDelete.name} » et ses calendriers ? Les fiches passées restent telles quelles.` : ''}
        details={deleteError ? <Typography variant="body2" color="error" role="alert">{deleteError}</Typography> : null}
        confirmLabel="Supprimer"
      />
      <ConfirmDialog
        open={Boolean(toRegenerate)}
        onClose={() => setToRegenerate(null)}
        onConfirm={confirmRegenerate}
        title="Régénérer le lien d’export"
        message="L’ancien lien cessera de fonctionner : il faudra coller le nouveau dans chaque plateforme."
        confirmLabel="Régénérer"
      />
    </Box>
  );
}
