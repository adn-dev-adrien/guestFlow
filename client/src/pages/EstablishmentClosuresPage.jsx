import React, { useEffect, useRef, useState } from 'react';
import {
  Box, IconButton, TextField, TableHead, TableBody, TableRow, TableCell,
  Tooltip, MenuItem, Alert, Typography, Button, Chip, ToggleButton, ToggleButtonGroup, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { frFR } from '@mui/x-date-pickers/locales';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import { useNavigate } from 'react-router';
import PageActionBar from '../components/PageActionBar';
import TableCard from '../components/TableCard';
import FormDialog from '../components/FormDialog';
import LoadingState from '../components/LoadingState';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import ConflictList from '../components/ConflictList';
import AbsenceFields, { absenceMoments } from '../components/AbsenceFields';
import UnsavedChangesDialog from '../components/UnsavedChangesDialog';
import useDirtyFormGuard from '../hooks/useDirtyFormGuard';
import { useAppDialogs } from '../components/DialogProvider';
import { calendarApi } from '../services/calendarApi';
import { catalogueApi } from '../services/catalogueApi';
import { displayDate } from '../utils/formatters';
import { dateWindowMessage } from '../utils/dateHorizon';
import { localIsoToday } from '../utils/isoDay';
import useServerToday from '../hooks/useServerToday';

function isoToDayjs(iso) {
  if (!iso) return null;
  const d = dayjs(iso);
  return d.isValid() ? d : null;
}
function dayjsToIso(d) {
  return d && d.isValid && d.isValid() ? d.format('YYYY-MM-DD') : '';
}

const ALL_PROPERTIES = 'ALL';

// specs/payments/payment-link-lifecycle.md rules 40, 41, 49 — the headlines of the dialog's conflict lines.
const CONFLICT_TITLES = {
  reservations: 'Réservation sur ces dates : fermeture impossible.',
  requests: 'Demande de paiement en cours sur ces dates.',
  devis: 'Devis en cours sur ces dates.',
};
const NO_CONFLICTS = { reservations: [], requests: [], devis: [] };
// The refusals of a save that come with their list: the list is the message.
const LISTED_REFUSALS = { RESERVATION_OVERLAP: 'reservations', OPEN_PAYMENT_REQUEST: 'requests' };

// specs/pricing/hourly-absences.md — the dialog's two kinds; a saved row keeps its own.
const DAYS = 'days';
const HOURS = 'hours';
const EMPTY_ABSENCE = {
  label: 'Absence', startDay: '', startTime: '', endDay: '', endTime: '',
};

const EMPTY_FORM = {
  mode: DAYS,
  absence: EMPTY_ABSENCE,
  propertyId: ALL_PROPERTIES,
  label: 'Fermeture établissement',
  startDate: '',
  endDate: '',
};

export default function EstablishmentClosuresPage({ barTabs }) {
  const { confirm, alert } = useAppDialogs();
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const today = useServerToday() || localIsoToday();
  const [closures, setClosures] = useState([]);
  const [absences, setAbsences] = useState([]);
  const [properties, setProperties] = useState([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [openedForm, setOpenedForm] = useState(EMPTY_FORM);
  const [dialogError, setDialogError] = useState('');
  const [saving, setSaving] = useState(false);
  const [endDateOpen, setEndDateOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [conflicts, setConflicts] = useState(NO_CONFLICTS);
  // The save refused for open requests: their line then says what to do (rule 41).
  const [requestsRefusal, setRequestsRefusal] = useState('');
  const [conflictsToken, setConflictsToken] = useState(0);
  const conflictsSeq = useRef(0);
  // Review of #917 — on a phone « Ouvrir » leaves in place: a closure being typed asks first.
  const navigate = useNavigate();
  const leaveGuard = useDirtyFormGuard({
    draft: dialogOpen ? form : null,
    saved: dialogOpen ? openedForm : null,
    navigate,
  });

  const load = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [closuresList, propsList, absenceList] = await Promise.all([
        calendarApi.getEstablishmentClosures(),
        catalogueApi.getProperties(),
        calendarApi.getAbsences(),
      ]);
      setAbsences(absenceList || []);
      setClosures(closuresList || []);
      setProperties(propsList || []);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  // Rules 41, 49 — as soon as the logement and both dates are set, the server says what the closure would
  // meet. Asked again when the operator comes back to this tab (a request withdrawn on the devis meanwhile).
  // Rule 18, readings of 2026-11-02 — a date typed outside the window (today ± 5 years) says so under its
  // field; the dialog neither previews nor saves it. A date the closure already had stays allowed.
  const outsideWindow = (field) => (Boolean(form[field]) && !(editId && openedForm[field] === form[field]) && dateWindowMessage(form[field], today)) || '';
  const windowRefused = Boolean(outsideWindow('startDate') || outsideWindow('endDate'));
  const hourly = form.mode === HOURS;
  const rangeSet = !hourly && Boolean(form.startDate && form.endDate && form.startDate < form.endDate)
    && !dateWindowMessage(form.startDate, today) && !dateWindowMessage(form.endDate, today);
  useEffect(() => {
    setRequestsRefusal('');
    if (!dialogOpen || !rangeSet) { setConflicts(NO_CONFLICTS); return undefined; }
    const seq = ++conflictsSeq.current;
    calendarApi.getClosureConflicts({
      propertyId: form.propertyId === ALL_PROPERTIES ? null : Number(form.propertyId),
      startDate: form.startDate,
      endDate: form.endDate,
    }).then((answer) => {
      if (seq === conflictsSeq.current) setConflicts({ ...NO_CONFLICTS, ...(answer || {}) });
    }).catch(() => {
      // The save is the judge: a failed look only leaves the lines out.
      if (seq === conflictsSeq.current) setConflicts(NO_CONFLICTS);
    });
    // Rule 62 — an answer still in flight belongs to dates the dialog no longer shows.
    return () => { conflictsSeq.current += 1; };
  }, [dialogOpen, rangeSet, form.propertyId, form.startDate, form.endDate, conflictsToken]);

  useEffect(() => {
    if (!dialogOpen) return undefined;
    const again = () => { if (document.visibilityState !== 'hidden') setConflictsToken((t) => t + 1); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [dialogOpen]);

  const openCreate = () => {
    setEditId(null);
    setForm(EMPTY_FORM);
    setOpenedForm(EMPTY_FORM);
    setDialogError('');
    setEndDateOpen(false);
    setDialogOpen(true);
  };

  const openEdit = (row) => {
    const opened = {
      ...EMPTY_FORM,
      propertyId: row.propertyId == null ? ALL_PROPERTIES : String(row.propertyId),
      label: row.label || 'Fermeture établissement',
      startDate: row.startDate || '',
      endDate: row.endDate || '',
    };
    setEditId(row.id);
    setForm(opened);
    setOpenedForm(opened);
    setDialogError('');
    setEndDateOpen(false);
    setDialogOpen(true);
  };

  const openAbsence = (row) => {
    const opened = {
      ...EMPTY_FORM,
      mode: HOURS,
      absence: {
        label: row.label, startDay: row.startAt.slice(0, 10), startTime: row.startAt.slice(11), endDay: row.endAt.slice(0, 10), endTime: row.endAt.slice(11),
      },
    };
    setEditId(row.id);
    setForm(opened);
    setOpenedForm(opened);
    setDialogError('');
    setDialogOpen(true);
  };

  const moments = absenceMoments(form.absence);
  const submitDisabled = saving || (hourly
    ? !moments.startAt || !moments.endAt || moments.startAt >= moments.endAt
    : !form.startDate || !form.endDate || form.startDate >= form.endDate || windowRefused);

  const handleSave = async () => {
    setSaving(true);
    setDialogError('');
    const payload = {
      propertyId: form.propertyId === ALL_PROPERTIES ? null : Number(form.propertyId),
      label: form.label,
      startDate: form.startDate,
      endDate: form.endDate,
    };
    try {
      if (hourly) {
        const absence = { label: form.absence.label, ...moments };
        if (editId) await calendarApi.updateAbsence(editId, absence);
        else await calendarApi.createAbsence(absence);
      } else if (editId) {
        await calendarApi.updateEstablishmentClosure(editId, payload);
      } else {
        await calendarApi.createEstablishmentClosure(payload);
      }
      setDialogOpen(false);
      await load();
      return true;
    } catch (err) {
      const listed = err && LISTED_REFUSALS[err.code];
      if (listed && Array.isArray(err[listed])) {
        setConflicts((prev) => ({ ...prev, [listed]: err[listed] }));
        if (listed === 'requests') setRequestsRefusal(err.error || '');
      } else {
        setDialogError(err.error || err.message || (hourly ? "Impossible d'enregistrer cette absence." : "Impossible d'enregistrer cette fermeture."));
      }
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
      message: 'Supprimer cette période de fermeture ?',
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await calendarApi.deleteEstablishmentClosure(id);
      await load();
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de supprimer cette fermeture.' });
    }
  };

  const handleDeleteAbsence = async (id) => {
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
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de supprimer cette absence.' });
    }
  };

  // Closures and absences share the list, in order of their start.
  const rows = [
    ...closures.map((row) => ({ kind: DAYS, row, start: row.startDate || '' })),
    ...absences.map((row) => ({ kind: HOURS, row, start: row.startAt })),
  ].sort((a, b) => a.start.localeCompare(b.start));

  const deleteButton = (onDelete) => (
    <Tooltip title="Supprimer">
      <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); onDelete(); }} aria-label="Supprimer">
        <DeleteIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );

  const propertyNameById = (id) => {
    const p = properties.find((x) => Number(x.id) === Number(id));
    return p ? p.name : `#${id}`;
  };

  return (
    <Box>
      <PageActionBar
        tabs={barTabs}
        title={phone ? 'Fermetures' : "Fermetures de l'établissement"}
        actionsBefore={[{
          node: (
            <Button key="add-closure" variant="contained" size="small" startIcon={<AddIcon />} onClick={openCreate}>
              {phone ? 'Ajouter' : 'Ajouter une fermeture'}
            </Button>
          ),
        }]}
      />

      <Box sx={{ maxWidth: { xs: '100%', md: 920, lg: 1200 }, mx: 'auto', px: { xs: 0, sm: 1 } }}>
        {loadError && <ErrorAlert message="Impossible de charger les fermetures." onRetry={load} sx={{ mb: 2 }} />}
        {loading && !loadError && <LoadingState label="Chargement des fermetures…" />}
        {!loading && !loadError && rows.length === 0 && (
          <EmptyState message="Aucune fermeture configurée." py={4} />
        )}
        {!loading && !loadError && rows.length > 0 && (
        <TableCard minWidth={760}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 600 }}>Logement</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>Libellé</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>Début</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>Fin</TableCell>
              <TableCell sx={{ fontWeight: 600 }} align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map(({ kind, row }) => (kind === HOURS ? (
              <TableRow key={`a${row.id}`} hover onClick={() => openAbsence(row)} sx={{ cursor: 'pointer', ...(row.past ? { '& td': { color: 'text.secondary' } } : {}) }}>
                <TableCell>
                  <Typography variant="body2" color="text.disabled" sx={{ fontStyle: 'italic' }}>Tous les logements</Typography>
                </TableCell>
                <TableCell>
                  {row.label}
                  <Chip size="small" variant="outlined" label="À l'heure" sx={{ ml: 1 }} />
                </TableCell>
                <TableCell colSpan={2}>{row.periodLabel}</TableCell>
                <TableCell align="right">{deleteButton(() => handleDeleteAbsence(row.id))}</TableCell>
              </TableRow>
            ) : (
              <TableRow
                key={row.id}
                hover
                onClick={() => openEdit(row)}
                sx={{ cursor: 'pointer' }}
              >
                <TableCell>
                  {row.propertyId == null ? (
                    <Typography variant="body2" color="text.disabled" sx={{ fontStyle: 'italic' }}>
                      Tous les logements
                    </Typography>
                  ) : (
                    row.propertyName || propertyNameById(row.propertyId)
                  )}
                </TableCell>
                <TableCell>{row.label || 'Fermeture établissement'}</TableCell>
                <TableCell>{displayDate(row.startDate)}</TableCell>
                <TableCell>{displayDate(row.endDate)}</TableCell>
                <TableCell align="right">{deleteButton(() => handleDelete(row.id))}</TableCell>
              </TableRow>
            )))}
          </TableBody>
        </TableCard>
        )}
      </Box>

      <FormDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editId ? (hourly ? 'Modifier l’absence' : 'Modifier la fermeture') : 'Ajouter une fermeture'}
        onSubmit={handleSave}
        submitDisabled={submitDisabled}
        submitLabel={saving ? 'Enregistrement…' : 'Enregistrer'}
        maxWidth={hourly ? 'md' : 'sm'}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {dialogError && <Alert severity="error">{dialogError}</Alert>}
          {!editId && (
            <ToggleButtonGroup
              exclusive
              fullWidth
              color="primary"
              value={form.mode}
              onChange={(e, mode) => { if (mode) { setForm((prev) => ({ ...prev, mode })); setDialogError(''); } }}
              aria-label="Type de fermeture"
              sx={{ '& .MuiToggleButton-root': { minHeight: 44, textTransform: 'none' } }}
            >
              <ToggleButton value={DAYS}>Journées entières</ToggleButton>
              <ToggleButton value={HOURS}>À l&apos;heure</ToggleButton>
            </ToggleButtonGroup>
          )}
          <LocalizationProvider
            dateAdapter={AdapterDayjs}
            adapterLocale="fr"
            localeText={frFR.components.MuiLocalizationProvider.defaultProps.localeText}
          >
            {hourly ? (
              <AbsenceFields
                value={form.absence}
                onChange={(patch) => setForm((prev) => ({ ...prev, absence: { ...prev.absence, ...patch } }))}
                newTab={!phone}
              />
            ) : (
              <>
                <TextField
                  select
                  label="Logement concerné"
                  value={form.propertyId}
                  onChange={(e) => setForm((prev) => ({ ...prev, propertyId: e.target.value }))}
                  fullWidth
                  helperText="« Tous les logements » pour une fermeture globale."
                >
                  <MenuItem value={ALL_PROPERTIES}>Tous les logements</MenuItem>
                  {properties.map((p) => (
                    <MenuItem key={p.id} value={String(p.id)}>{p.name}</MenuItem>
                  ))}
                </TextField>
                <TextField
                  label="Libellé"
                  value={form.label}
                  onChange={(e) => setForm((prev) => ({ ...prev, label: e.target.value }))}
                  fullWidth
                />
                <DatePicker
                  label="Début de fermeture"
                  value={isoToDayjs(form.startDate)}
                  onChange={(value) => setForm((prev) => ({ ...prev, startDate: dayjsToIso(value) }))}
                  onAccept={(value, context) => {
                    const iso = dayjsToIso(value);
                    const nextDayIso = value && value.isValid()
                      ? value.add(1, 'day').format('YYYY-MM-DD')
                      : '';
                    setForm((prev) => ({
                      ...prev,
                      startDate: iso,
                      // Pre-fill the reopening date with start+1 (= one closed day)
                      // whenever it's empty or no longer valid (≤ new start).
                      endDate: (!prev.endDate || prev.endDate <= iso) ? nextDayIso : prev.endDate,
                    }));
                    // Rule 21 — a date typed in the field keeps the focus there; only a calendar pick opens the next one.
                    if (context?.source === 'view') setEndDateOpen(true);
                  }}
                  format="DD/MM/YYYY"
                  slotProps={{ textField: { fullWidth: true, error: Boolean(outsideWindow('startDate')), helperText: outsideWindow('startDate') || undefined } }}
                />
                <DatePicker
                  label="Réouverture"
                  open={endDateOpen}
                  onOpen={() => setEndDateOpen(true)}
                  onClose={() => setEndDateOpen(false)}
                  value={isoToDayjs(form.endDate)}
                  onChange={(value) => setForm((prev) => ({ ...prev, endDate: dayjsToIso(value) }))}
                  minDate={form.startDate ? dayjs(form.startDate).add(1, 'day') : undefined}
                  format="DD/MM/YYYY"
                  slotProps={{
                    textField: {
                      fullWidth: true,
                      error: Boolean(outsideWindow('endDate')),
                      helperText: (!outsideWindow('startDate') && outsideWindow('endDate')) || 'Premier jour à nouveau disponible. Ex : du 15 au 16 = un seul jour fermé (le 15).',
                    },
                  }}
                />
                <ConflictList
                  severity="error"
                  title={CONFLICT_TITLES.reservations}
                  items={conflicts.reservations.map((r) => ({ ...r, key: `r${r.id}` }))}
                  newTab={!phone}
                />
                <ConflictList
                  severity="warning"
                  groups={[
                    { title: requestsRefusal || CONFLICT_TITLES.requests, items: conflicts.requests.map((r) => ({ ...r, key: `l${r.linkId}` })) },
                    { title: CONFLICT_TITLES.devis, items: conflicts.devis.map((d) => ({ ...d, key: `d${d.reservationId}` })) },
                  ]}
                  newTab={!phone}
                />
              </>
            )}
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
