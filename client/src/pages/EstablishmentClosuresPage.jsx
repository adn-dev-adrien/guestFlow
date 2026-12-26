import React, { useEffect, useRef, useState } from 'react';
import {
  Box, TextField, MenuItem, Alert, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { useNavigate, useSearchParams } from 'react-router';
import DateField from '../components/DateField';
import SectionEffects from '../components/SectionEffects';
import SectionEntries from '../components/SectionEntries';
import EffectLines from '../components/EffectLines';
import FormDialog from '../components/FormDialog';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import ConflictList from '../components/ConflictList';
import UnsavedChangesDialog from '../components/UnsavedChangesDialog';
import useDirtyFormGuard from '../hooks/useDirtyFormGuard';
import { useAppDialogs } from '../components/DialogProvider';
import { calendarApi } from '../services/calendarApi';
import { catalogueApi } from '../services/catalogueApi';
import { CLOSURES_SECTION as SECTION } from '../constants/closuresSections';
import { dateWindowMessage } from '../utils/dateHorizon';
import { addIsoDays, localIsoToday } from '../utils/isoDay';
import useServerToday from '../hooks/useServerToday';

const ALL_PROPERTIES = 'ALL';
const NO_LINES = { stops: [], goes: [] };

// specs/payments/payment-link-lifecycle.md rules 40, 41, 49 — the headlines of the dialog's conflict lines.
const CONFLICT_TITLES = {
  reservations: 'Réservation sur ces dates : fermeture impossible.',
  requests: 'Demande de paiement en cours sur ces dates : la retirer avant d’enregistrer la fermeture.',
  devis: 'Devis en cours sur ces dates.',
};
const NO_CONFLICTS = { reservations: [], requests: [], devis: [], effects: [] };
// The refusals of a save that come with their list: the list is the message.
const LISTED_REFUSALS = { RESERVATION_OVERLAP: 'reservations', OPEN_PAYMENT_REQUEST: 'requests' };

const EMPTY_FORM = {
  propertyId: ALL_PROPERTIES,
  label: 'Fermeture établissement',
  startDate: '',
  endDate: '',
};

/**
 * EstablishmentClosuresPage — the « Fermetures » section of `/parametres/vacances-fermetures`
 * (specs/pricing/closures-absences-split.md rules 5-13): what a closure stops, its list, its dialog.
 *
 * Props:
 *   addRef:    { current } — the section hands its « add » action to the page bar through it
 *   onChanged: () => void  — a closure was saved or deleted (the sub-menu's counts are read again)
 *   wording:   { stops, goes } — the section's lines, as the server composes them (rule 19)
 */
export default function EstablishmentClosuresPage({ addRef, onChanged, wording = NO_LINES }) {
  const { confirm, alert } = useAppDialogs();
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const today = useServerToday() || localIsoToday();
  const [closures, setClosures] = useState([]);
  const [properties, setProperties] = useState([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [openedForm, setOpenedForm] = useState(EMPTY_FORM);
  const [dialogError, setDialogError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [conflicts, setConflicts] = useState(NO_CONFLICTS);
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
      const [closuresList, propsList] = await Promise.all([
        calendarApi.getEstablishmentClosures(),
        catalogueApi.getProperties(),
      ]);
      setClosures(closuresList || []);
      setProperties(propsList || []);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  // planning-two-views rule 18 — `?ouvrir=<id>` (a closure bar of the planning) opens that closure once the list is read; a closure that is gone opens nothing.
  const [searchParams, setSearchParams] = useSearchParams();
  const wanted = searchParams.get('ouvrir');
  useEffect(() => {
    if (!wanted || loading) return;
    const row = closures.find((c) => String(c.id) === wanted);
    if (row) openEdit(row);
    const next = new URLSearchParams(searchParams);
    next.delete('ouvrir');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, loading]);

  // Rules 41, 49 — as soon as the logement and both dates are set, the server says what the closure would
  // meet. Asked again when the operator comes back to this tab (a request withdrawn on the devis meanwhile).
  // Rule 18, readings of 2026-11-02 — a date typed outside the window (today ± 5 years) says so under its
  // field; the dialog neither previews nor saves it. A date the closure already had stays allowed.
  const outsideWindow = (field) => (Boolean(form[field]) && !(editId && openedForm[field] === form[field]) && dateWindowMessage(form[field], today)) || '';
  const windowRefused = Boolean(outsideWindow('startDate') || outsideWindow('endDate'));
  const reversed = Boolean(form.startDate && form.endDate && form.endDate <= form.startDate);
  const rangeSet = Boolean(form.startDate && form.endDate && form.startDate < form.endDate)
    && !dateWindowMessage(form.startDate, today) && !dateWindowMessage(form.endDate, today);
  useEffect(() => {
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
    setDialogOpen(true);
  };

  useEffect(() => {
    addRef.current = openCreate;
    return () => { addRef.current = null; };
  });

  // Rule 13 — a reservation or an open payment request on the dates refuses the save: nothing to click, no effect to announce.
  const blocked = conflicts.reservations.length > 0 || conflicts.requests.length > 0;
  const submitDisabled = saving || blocked || !form.startDate || !form.endDate || form.startDate >= form.endDate || windowRefused;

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
      if (editId) {
        await calendarApi.updateEstablishmentClosure(editId, payload);
      } else {
        await calendarApi.createEstablishmentClosure(payload);
      }
      setDialogOpen(false);
      await load();
      onChanged();
      return true;
    } catch (err) {
      const listed = err && LISTED_REFUSALS[err.code];
      if (listed && Array.isArray(err[listed])) {
        setConflicts((prev) => ({ ...prev, [listed]: err[listed] }));
      } else {
        setDialogError(err.error || err.message || 'Impossible d’enregistrer cette fermeture.');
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
      onChanged();
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de supprimer cette fermeture.' });
    }
  };

  const propertyNameById = (id) => {
    const p = properties.find((x) => Number(x.id) === Number(id));
    return p ? p.name : `#${id}`;
  };

  const entries = closures.map((row) => ({
    id: row.id,
    label: row.label || 'Fermeture établissement',
    status: row.status,
    detail: row.periodLabel,
    badges: [
      { label: row.propertyId == null ? 'Tous les logements' : (row.propertyName || propertyNameById(row.propertyId)), status: 'neutral' },
      { label: `${row.nights} ${row.nights > 1 ? 'nuits' : 'nuit'}`, status: 'error' },
    ],
  }));

  return (
    <Box>
      <SectionEffects icon={<SECTION.Icon />} tone={SECTION.tone} title={SECTION.label} lead={SECTION.lead} stops={wording.stops} goes={wording.goes} />
      {loadError && <ErrorAlert message="Impossible de charger les fermetures." onRetry={load} sx={{ mb: 2 }} />}
      {loading && !loadError && <LoadingState label="Chargement des fermetures…" />}
      {!loading && !loadError && (
        <SectionEntries
          entries={entries}
          onOpen={(id) => openEdit(closures.find((c) => c.id === id))}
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
        title={editId ? 'Modifier la fermeture' : SECTION.addLabel}
        onSubmit={handleSave}
        submitDisabled={submitDisabled}
        submitLabel={saving ? 'Enregistrement…' : 'Enregistrer'}
        maxWidth="sm"
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {dialogError && <Alert severity="error">{dialogError}</Alert>}
          <TextField
            select
            label="Logement"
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
          <DateField
            label="Premier jour fermé"
            value={form.startDate}
            onChange={(e) => {
              const iso = e.target.value;
              // The reopening follows (start + 1 = one closed day) whenever it is empty or no longer after the start.
              setForm((prev) => ({
                ...prev,
                startDate: iso,
                endDate: iso && (!prev.endDate || prev.endDate <= iso) ? addIsoDays(iso, 1) : prev.endDate,
              }));
            }}
            error={Boolean(outsideWindow('startDate'))}
            helperText={outsideWindow('startDate') || undefined}
            fullWidth
          />
          <DateField
            label="Réouverture"
            value={form.endDate}
            onChange={(e) => setForm((prev) => ({ ...prev, endDate: e.target.value }))}
            slotProps={{ htmlInput: { min: form.startDate ? addIsoDays(form.startDate, 1) : undefined } }}
            error={Boolean(outsideWindow('endDate')) || reversed}
            helperText={(!outsideWindow('startDate') && outsideWindow('endDate')) || (reversed && 'La réouverture suit le premier jour fermé.') || 'Premier jour à nouveau disponible. Ex : du 15 au 16 = un seul jour fermé (le 15).'}
            fullWidth
          />
          {blocked ? null : <EffectLines lines={conflicts.effects} />}
          <ConflictList
            severity="error"
            groups={[
              { title: CONFLICT_TITLES.reservations, items: conflicts.reservations.map((r) => ({ ...r, key: `r${r.id}` })) },
              { title: CONFLICT_TITLES.requests, items: conflicts.requests.map((r) => ({ ...r, key: `l${r.linkId}` })) },
            ]}
            newTab={!phone}
          />
          <ConflictList
            severity="warning"
            title={CONFLICT_TITLES.devis}
            items={conflicts.devis.map((d) => ({ ...d, key: `d${d.reservationId}` }))}
            newTab={!phone}
          />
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
