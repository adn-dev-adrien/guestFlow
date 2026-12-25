import React, { useEffect, useState } from 'react';
import { Alert, Box, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useNavigate } from 'react-router';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { frFR } from '@mui/x-date-pickers/locales';
import 'dayjs/locale/fr';
import SectionEffects from '../components/SectionEffects';
import SectionEntries from '../components/SectionEntries';
import FormDialog from '../components/FormDialog';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import AbsenceFields, { absenceMoments } from '../components/AbsenceFields';
import UnsavedChangesDialog from '../components/UnsavedChangesDialog';
import useDirtyFormGuard from '../hooks/useDirtyFormGuard';
import { useAppDialogs } from '../components/DialogProvider';
import { calendarApi } from '../services/calendarApi';
import { ABSENCES_SECTION as SECTION } from '../constants/closuresSections';

const EMPTY_FORM = {
  label: 'Absence', startDay: '', startTime: '', endDay: '', endTime: '',
};

/**
 * OperatorAbsencesPage — the « Absences » section of `/parametres/vacances-fermetures`
 * (specs/pricing/hourly-absences.md; specs/pricing/closures-absences-split.md rules 5-13): the operator is not on site, the
 * lodgings stay open. What it stops, its list, its dialog.
 *
 * Props:
 *   addRef:    { current } — the section hands its « add » action to the page bar through it
 *   onChanged: () => void  — an absence was saved or deleted (the sub-menu's counts are read again)
 */
export default function OperatorAbsencesPage({ addRef, onChanged }) {
  const { confirm, alert } = useAppDialogs();
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const [absences, setAbsences] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [openedForm, setOpenedForm] = useState(EMPTY_FORM);
  const [dialogError, setDialogError] = useState('');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const leaveGuard = useDirtyFormGuard({ draft: dialogOpen ? form : null, saved: dialogOpen ? openedForm : null, navigate });

  const load = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      setAbsences((await calendarApi.getAbsences()) || []);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const openCreate = () => {
    setEditId(null);
    setForm(EMPTY_FORM);
    setOpenedForm(EMPTY_FORM);
    setDialogError('');
    setDialogOpen(true);
  };
  useEffect(() => {
    addRef.current = openCreate;
    return () => { addRef.current = null; };
  });

  const openEdit = (row) => {
    const opened = {
      label: row.label, startDay: row.startAt.slice(0, 10), startTime: row.startAt.slice(11), endDay: row.endAt.slice(0, 10), endTime: row.endAt.slice(11),
    };
    setEditId(row.id);
    setForm(opened);
    setOpenedForm(opened);
    setDialogError('');
    setDialogOpen(true);
  };

  const moments = absenceMoments(form);
  const submitDisabled = saving || !moments.startAt || !moments.endAt || moments.startAt >= moments.endAt;

  const handleSave = async () => {
    setSaving(true);
    setDialogError('');
    try {
      const body = { label: form.label, ...moments };
      if (editId) await calendarApi.updateAbsence(editId, body);
      else await calendarApi.createAbsence(body);
      setDialogOpen(false);
      await load();
      onChanged();
      return true;
    } catch (err) {
      setDialogError(err.error || err.message || 'Impossible d’enregistrer cette absence.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveAndLeave = async () => {
    if (await handleSave()) leaveGuard.confirmLeave();
    else leaveGuard.dismissGuard();
  };

  const handleDelete = async (id) => {
    const ok = await confirm({
      title: 'Confirmer la suppression',
      message: 'Supprimer cette absence ?',
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await calendarApi.deleteAbsence(id);
      await load();
      onChanged();
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de supprimer cette absence.' });
    }
  };

  const entries = absences.map((row) => ({
    id: row.id,
    label: row.label,
    status: row.status,
    detail: row.periodLabel,
    badges: [{ label: row.durationLabel, status: 'info' }],
  }));

  return (
    <Box>
      <SectionEffects icon={<SECTION.Icon />} tone={SECTION.tone} title={SECTION.label} lead={SECTION.lead} stops={SECTION.stops} goes={SECTION.goes} />
      {loadError && <ErrorAlert message="Impossible de charger les absences." onRetry={load} sx={{ mb: 2 }} />}
      {loading && !loadError && <LoadingState label="Chargement des absences…" />}
      {!loading && !loadError && (
        <SectionEntries
          entries={entries}
          onOpen={(id) => openEdit(absences.find((a) => a.id === id))}
          onDelete={handleDelete}
          emptyIcon={<SECTION.Icon />}
          emptyTitle={SECTION.emptyTitle}
          emptyMessage={SECTION.emptyMessage}
          addLabel={SECTION.addLabel}
          onAdd={openCreate}
        />
      )}

      <FormDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editId ? 'Modifier l’absence' : SECTION.addLabel}
        onSubmit={handleSave}
        submitDisabled={submitDisabled}
        submitLabel={saving ? 'Enregistrement…' : 'Enregistrer'}
        maxWidth="md"
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {dialogError && <Alert severity="error">{dialogError}</Alert>}
          <LocalizationProvider
            dateAdapter={AdapterDayjs}
            adapterLocale="fr"
            localeText={frFR.components.MuiLocalizationProvider.defaultProps.localeText}
          >
            <AbsenceFields value={form} onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))} newTab={!phone} editId={editId} />
          </LocalizationProvider>
        </Box>
      </FormDialog>
      <UnsavedChangesDialog
        open={leaveGuard.guardDialogOpen}
        onStay={leaveGuard.dismissGuard}
        onDiscard={() => { setDialogOpen(false); leaveGuard.confirmLeave(); }}
        onSaveAndQuit={saveAndLeave}
      />
    </Box>
  );
}
