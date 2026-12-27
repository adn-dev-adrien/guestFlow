/**
 * PropertyPlatformsTab — « Plateformes & iCal » tab of the property page
 * (specs/settings/settings-rationalization.md rules 18, 21).
 *
 * Only what belongs to THIS property is edited here: each platform's iCal URL, its sync, disabling
 * it, removing a configured feed, adding a platform, and the export link. The platform's global
 * settings (commission, acompte, tourist tax, payout, colour) are shown as read-only chips with a
 * link to Paramètres → Plateformes — changing them here used to change them for every property.
 *
 * A disabled calendar greys its content (chips, URL, sync line) but not the buttons that still
 * work: « Réactiver » is filled and « Retirer » keeps its colour; only « Synchroniser » is greyed.
 * A stopped calendar (`isActive = 0`, specs/platforms/ical-import-hardening.md rule 2) carries « Arrêté » and has
 * no « Synchroniser ». The status line is the server's `syncStatus` (rule 9): when, and what changed;
 * the engine's full sentence is its tooltip. The URL editor also carries the « séjours en CLOSED »
 * switch (specs/platforms/lodgify-decommission.md §3 rule 16): a feed that names every stay « CLOSED - Not
 * available », as Booking.com does, whatever the platform is called.
 *
 * Below the calendars, the block « Identifiants des plateformes » is drawn by the plugins that tie a property to a platform
 * (slot `property.platforms`: Booking establishment number, Airbnb listing, Gîtes de France gîte, Google code and page —
 * specs/plugins/plugins-list-detail.md rule 16); each field saves on its own row, and the block is absent when no plugin contributes.
 *
 * Props: propertyId, propertyName, canManage
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Link, Stack, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import SyncIcon from '@mui/icons-material/Sync';
import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import IcalExportCard from '../IcalExportCard';
import PlatformCalendarLine from '../PlatformCalendarLine';
import Slot from '../../plugins/sdk/Slot';
import { useSlot } from '../../plugins/sdk/useSlot';
import { useToast } from '../DialogProvider';
import { normalizePlatformKey } from '../../constants/platforms';

const isStopped = (row) => Boolean(row.sourceId) && row.isActive === false;

export default function PropertyPlatformsTab({ propertyId, propertyName, canManage }) {
  const { showSuccess, showError } = useToast();
  const [rows, setRows] = useState(null);
  const [settings, setSettings] = useState([]);
  const [busyKey, setBusyKey] = useState(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [listings, setListings] = useState([]);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const identifierFields = useSlot('property.platforms');

  const load = useCallback(async () => {
    const [res, platformSettings] = await Promise.all([
      catalogueApi.getPropertyPlatforms(propertyId),
      calendarApi.getPlatformSettings().catch(() => ({ platforms: [] })),
    ]);
    setRows(res.platforms || []);
    setSettings(platformSettings.platforms || []);
  }, [propertyId]);
  useEffect(() => { load().catch(() => setRows([])); }, [load]);
  // Read-only: the grouped listings this property belongs to (specs/platforms/grouped-platform-listings.md rule 3).
  useEffect(() => {
    Promise.resolve().then(() => calendarApi.getPropertyIcalListings(propertyId)).then((l) => setListings(Array.isArray(l) ? l : [])).catch(() => setListings([]));
  }, [propertyId]);

  const commissionOf = useMemo(() => {
    const map = new Map(settings.map((p) => [normalizePlatformKey(p.name), p.commissionPercent]));
    return (row) => map.get(normalizePlatformKey(row.platformLabel));
  }, [settings]);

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

  // Configure-on-demand: create this property's source row the first time, update it afterwards.
  const upsert = (row, changes) => {
    const payload = {
      platformKey: row.platformKey,
      platformLabel: row.platformLabel,
      url: changes.url !== undefined ? changes.url : (row.url || ''),
      disabled: changes.disabled !== undefined ? changes.disabled : Boolean(row.disabled),
      feedMarksStaysClosed: changes.feedMarksStaysClosed !== undefined ? changes.feedMarksStaysClosed : Boolean(row.feedMarksStaysClosed),
    };
    return row.sourceId
      ? catalogueApi.updatePropertyIcalSource(propertyId, row.sourceId, payload)
      : catalogueApi.createPropertyIcalSource(propertyId, payload);
  };

  const addPlatform = async () => {
    const name = newName.trim();
    if (!name) return;
    // Registers the platform (empty colour ⇒ the built-in / grey default); its settings live in Plateformes.
    await run('new', () => calendarApi.setPlatformColor(name, ''), 'Plateforme ajoutée.');
    setNewName('');
    setAdding(false);
  };

  if (rows === null) return <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><CircularProgress /></Box>;

  return (
    <>
      <Alert severity="info" sx={{ mb: 2 }}>
        Commission, acompte, taxe de séjour, virement et couleur valent pour tous les logements : ils se
        modifient dans <Link component={RouterLink} to="/settings/plateformes">Plateformes</Link>. Ici,
        seulement les calendriers de ce logement.
      </Alert>

      {listings.map((l) => (
        <Alert key={l.id} severity="info" icon={false} sx={{ mb: 2 }} data-testid={`listing-membership-${l.id}`}>
          Fait partie de l&apos;annonce groupée « {l.name} » ·{' '}
          <Link component={RouterLink} to="/settings/plateformes">Paramètres › Plateformes</Link>
        </Alert>
      ))}

      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1, flexWrap: 'wrap' }}>
            <Typography variant="sectionHeader">Calendriers importés</Typography>
            <Button
              variant="outlined"
              startIcon={<SyncIcon />}
              onClick={async () => {
                setSyncingAll(true);
                try { await catalogueApi.syncAllPropertyIcalSources(propertyId); await load(); } finally { setSyncingAll(false); }
              }}
              disabled={!canManage || syncingAll || !rows.some((r) => r.url && !r.disabled && !isStopped(r))}
            >
              {syncingAll ? 'Synchronisation…' : 'Synchroniser tout'}
            </Button>
          </Box>

          {rows.map((row) => (
            <PlatformCalendarLine
              key={row.platformKey}
              row={row}
              commission={commissionOf(row)}
              canManage={canManage}
              busy={busyKey === row.platformKey}
              onSave={({ url, feedMarksStaysClosed }) => run(row.platformKey, () => upsert(row, { url, feedMarksStaysClosed }), 'Calendrier enregistré.')}
              onSync={() => run(row.platformKey, () => catalogueApi.syncPropertyIcalSource(propertyId, row.sourceId), 'Calendrier synchronisé.')}
              onToggleDisabled={() => run(row.platformKey, () => upsert(row, { disabled: !row.disabled }))}
              onRemove={() => run(row.platformKey, () => catalogueApi.deletePropertyIcalSource(propertyId, row.sourceId), 'Calendrier retiré.')}
            />
          ))}

          <Box sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1.5 }}>
            {adding ? (
              <Box sx={{ display: 'flex', gap: 1, flexDirection: { xs: 'column', sm: 'row' } }}>
                <TextField
                  size="small"
                  label="Nom de la plateforme"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addPlatform(); }}
                  placeholder="ex: Vrbo"
                  autoFocus
                  fullWidth
                />
                <Button variant="contained" onClick={addPlatform} disabled={!newName.trim()}>Ajouter</Button>
                <Button onClick={() => { setAdding(false); setNewName(''); }}>Annuler</Button>
              </Box>
            ) : (
              <Button startIcon={<AddIcon />} onClick={() => setAdding(true)} disabled={!canManage}>Ajouter une plateforme</Button>
            )}
          </Box>
        </CardContent>
      </Card>

      {identifierFields.length > 0 && (
        <Card sx={{ mb: 3 }}>
          <CardContent>
            <Typography variant="sectionHeader" component="h2" sx={{ mb: 1.5 }}>Identifiants des plateformes</Typography>
            <Stack spacing={2}>
              <Slot name="property.platforms" propertyId={propertyId} propertyName={propertyName} canManage={canManage} />
            </Stack>
          </CardContent>
        </Card>
      )}

      <IcalExportCard propertyId={propertyId} propertyName={propertyName} />
    </>
  );
}
