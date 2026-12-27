import React, { useEffect, useState, useCallback } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined';
import LockOpenIcon from '@mui/icons-material/LockOpen';
import SchoolHolidayFormFields, { zoneRefusal } from './SchoolHolidayFormFields';
import SchoolHolidaysSyncLine from './SchoolHolidaysSyncLine';
import { ZONE_COLORS, ZONE_KEYS } from './zoneColors';
import {
  FormDialog, LoadingState, ErrorAlert, SectionEffects, SectionEntries, useAppDialogs, api,
} from '../sdk';

const emptyForm = {
  label: '',
  zoneA_start: '', zoneA_end: '',
  zoneB_start: '', zoneB_end: '',
  zoneC_start: '', zoneC_end: '',
};

const ORIGIN_BADGE = {
  official: { label: 'Source officielle', status: 'info' },
  locked: { label: 'Modifiée à la main', status: 'warning' },
  manual: { label: 'Ajoutée à la main', status: 'neutral' },
};

const LEAD = 'Les dates officielles des trois zones, reprises par le calendrier et les saisons.';
const GOES = ['Repères colorés par zone sur le calendrier', 'Saisons tarifaires calées sur ces dates', 'Aucune nuit bloquée, aucun prix changé ici'];

function ZoneDates({ period }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' }, gap: 0.75, mt: 0.5 }}>
      {ZONE_KEYS.map((zone) => (
        <Typography key={zone} variant="caption" component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap', color: 'text.secondary' }}>
          <Box component="span" aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', flex: 'none', bgcolor: ZONE_COLORS[zone] }} />
          <Box component="b" sx={{ color: 'text.primary' }}>{zone}</Box>
          {period.zoneLabels[zone] || '—'}
        </Typography>
      ))}
    </Box>
  );
}

/**
 * SchoolHolidaysPage — the « Vacances scolaires » section of `/parametres/vacances-fermetures`
 * (specs/pricing/closures-absences-split.md rules 5-9, 11, 13).
 *
 * Props:
 *   addRef:    { current } — the section hands its « add » action to the page bar through it
 *   onChanged: () => void  — a period was saved or deleted (the sub-menu's counts are read again)
 */
export default function SchoolHolidaysPage({ addRef, onChanged }) {
  const { confirm } = useAppDialogs();
  const [periods, setPeriods] = useState([]);
  const [syncState, setSyncState] = useState(null);
  const [syncing, setSyncing] = useState(false);

  const [editPeriod, setEditPeriod] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [validationError, setValidationError] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const reload = useCallback(async () => {
    setLoadError(false);
    try {
      const data = await api.getSchoolHolidays();
      setPeriods(data?.periods || []);
      setSyncState(data?.syncState || null);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const setField = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const openCreate = () => {
    setEditPeriod(null);
    setForm(emptyForm);
    setValidationError('');
    setDialogOpen(true);
  };
  useEffect(() => {
    addRef.current = openCreate;
    return () => { addRef.current = null; };
  });

  const openEdit = (id) => {
    const period = periods.find((p) => p.id === id);
    setEditPeriod(period);
    setForm({
      label: period.label || '',
      zoneA_start: period.zoneA_start || '',
      zoneA_end: period.zoneA_end || '',
      zoneB_start: period.zoneB_start || '',
      zoneB_end: period.zoneB_end || '',
      zoneC_start: period.zoneC_start || '',
      zoneC_end: period.zoneC_end || '',
    });
    setValidationError('');
    setDialogOpen(true);
  };

  const handleSave = async () => {
    setValidationError('');
    try {
      if (editPeriod) {
        await api.updateSchoolHoliday(editPeriod.id, form);
      } else {
        await api.createSchoolHoliday(form);
      }
      setDialogOpen(false);
      await reload();
      onChanged();
    } catch (e) {
      setValidationError(e?.body?.error || e?.message || 'Erreur lors de l’enregistrement.');
    }
  };

  const handleDelete = async (id) => {
    const period = periods.find((p) => p.id === id);
    const ok = await confirm({
      title: 'Confirmer la suppression',
      message: period.origin === 'manual'
        ? 'Supprimer cette période de vacances ?'
        : 'Supprimer cette période ? Elle a été importée automatiquement et sera ré-importée à la prochaine mise à jour.',
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    await api.deleteSchoolHoliday(id);
    await reload();
    onChanged();
  };

  const handleUnlock = async () => {
    await api.unlockSchoolHoliday(editPeriod.id);
    setDialogOpen(false);
    await reload();
    onChanged();
  };

  const triggerSync = async () => {
    setSyncing(true);
    try {
      await api.syncSchoolHolidays();
    } catch (e) {
      // Surface server-side errors via the reloaded sync line (lastSyncStatus will reflect).
    } finally {
      await reload();
      onChanged();
      setSyncing(false);
    }
  };

  const entries = periods.map((period) => ({
    id: period.id,
    label: period.label,
    status: period.status,
    detail: <ZoneDates period={period} />,
    badges: [ORIGIN_BADGE[period.origin]],
  }));

  const zoneErrors = ZONE_KEYS.some((zone) => zoneRefusal(form, zone));
  const anyZone = ZONE_KEYS.some((zone) => form[`zone${zone}_start`] && form[`zone${zone}_end`]);

  return (
    <Box>
      <SectionEffects icon={<SchoolOutlinedIcon />} tone="warning" title="Vacances scolaires" lead={LEAD} goes={GOES} goesTitle="Ce que ça change" />
      <SchoolHolidaysSyncLine syncState={syncState} onSync={triggerSync} busy={syncing} />
      {loadError && <ErrorAlert message="Impossible de charger les vacances scolaires." onRetry={reload} sx={{ mb: 2 }} />}
      {loading && !loadError && <LoadingState label="Chargement des vacances scolaires…" />}
      {!loading && !loadError && (
        <SectionEntries
          entries={entries}
          onOpen={openEdit}
          onDelete={handleDelete}
          emptyIcon={<SchoolOutlinedIcon />}
          emptyTitle="Aucune période"
          emptyMessage="Importez les dates officielles ou ajoutez une période."
          addLabel="Ajouter une période"
          onAdd={openCreate}
        />
      )}

      <FormDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editPeriod ? 'Modifier la période' : 'Ajouter une période'}
        onSubmit={handleSave}
        submitDisabled={!form.label?.trim() || !anyZone || zoneErrors}
        maxWidth="md"
      >
        {editPeriod && editPeriod.origin !== 'manual' ? (
          <Alert
            severity="info"
            icon={<SchoolOutlinedIcon fontSize="inherit" />}
            sx={{ mb: 2 }}
            action={editPeriod.origin === 'locked' ? (
              <Button size="small" startIcon={<LockOpenIcon />} onClick={handleUnlock}>Reprendre les dates officielles</Button>
            ) : null}
          >
            {editPeriod.origin === 'official'
              ? 'Source officielle (data.education.gouv.fr). Une modification la retire de la mise à jour automatique.'
              : 'Modifiée à la main : la mise à jour automatique ne la touche plus.'}
          </Alert>
        ) : null}
        <SchoolHolidayFormFields form={form} setField={setField} validationError={validationError} />
      </FormDialog>
    </Box>
  );
}
