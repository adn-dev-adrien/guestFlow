/**
 * PlanningLaundryCard — the laundry card of a planning day, with the dialogs it opens
 * (specs/plugins/plugins-phase-2-hosts.md rules 5 and 7; specs/linen/skip-laundry-trip.md,
 * specs/linen/laundry-extra-trip.md, specs/linen/laundry-inline-quantities.md).
 *
 * Rendered by the planning's `planning.days` slot. After any write it calls `reload()`, which
 * reloads the laundry of the window shown: a skip or a quantity moves the next trips and the stock
 * line too.
 *
 * The quantities of « À apporter » are edited in place (specs/linen/laundry-inline-quantities.md rule 5): the figure
 * typed shows at once, the touched types are sent after a short pause, one request at a time; a failure puts the
 * server's figures back. What is pending is sent on « Terminer » and when the card is left.
 *
 * Props: date (ISO), entry (the card of `GET /api/planning/laundry/days`: kind, isSkipped, dropOff, pickUp,
 * stillAtLaundry, dropOffComputed, editableTypes, inventoryAfter, manualAddition, extraTrip, leftAtLaundry), reload().
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, useAuth, useToast, isReceptionOnly, ConfirmDialog } from '../sdk';
import LaundryDayCard from './LaundryDayCard';
import LaundryExtraTripDialog from './LaundryExtraTripDialog';

export default function PlanningLaundryCard({ date, entry, reload }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showError } = useToast();
  // specs/linen/laundry-extra-trip.md §3.5 rule 17 — the reception sees the extra trips read-only.
  const receptionMode = isReceptionOnly(user);
  // Optimistic skip flag (specs/linen/skip-laundry-trip.md §3.3 rule 12): flipped at once, reverted on error.
  const [skipped, setSkipped] = useState(Boolean(entry.isSkipped));
  const [editing, setEditing] = useState(false);
  // The figures typed and not yet taken over from the server's card, by type.
  const [shown, setShown] = useState({});
  const [saveStatus, setSaveStatus] = useState('');
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraSaving, setExtraSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => { setSkipped(Boolean(entry.isSkipped)); }, [entry.isSkipped]);

  const toggleSkip = async (day, nextValue) => {
    if (nextValue) { await flush(); setEditing(false); }
    setSkipped(nextValue);
    try {
      if (nextValue) await api.addLaundrySkip(day);
      else await api.removeLaundrySkip(day);
      await reload();
    } catch (err) {
      setSkipped(!nextValue);
      showError(`Impossible d'enregistrer le voyage non réalisé. ${err?.message || ''}`);
    }
  };

  const pending = useRef({});
  const timer = useRef(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const latest = useRef({});
  latest.current = { date, reload, showError, entry };

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = null;
    if (inFlight.current || Object.keys(pending.current).length === 0) return;
    const batch = pending.current;
    pending.current = {};
    inFlight.current = true;
    if (mounted.current) setSaveStatus('Enregistrement…');
    try {
      await api.setLaundryDropOff(latest.current.date, batch);
      await latest.current.reload();
      inFlight.current = false;
      if (Object.keys(pending.current).length > 0) { await flush(); return; }
      if (mounted.current) { setShown({}); setSaveStatus('Enregistré'); }
    } catch (err) {
      inFlight.current = false;
      pending.current = {};
      if (mounted.current) { setShown({}); setSaveStatus(''); }
      latest.current.showError(`Impossible d'enregistrer les quantités. ${err?.message || ''}`);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      flush();
    };
  }, [flush]);

  const changeCount = (type, value) => {
    const computed = entry.dropOffComputed?.[type];
    pending.current = { ...pending.current, [type]: value };
    setShown((prev) => ({ ...prev, [type]: value === null ? (Number(computed) || 0) : value }));
    setSaveStatus('Enregistrement…');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  };

  const toggleEdit = (next) => {
    if (!next) flush();
    setEditing(next);
    if (!next) setSaveStatus('');
  };

  const saveExtra = async (day, payload) => {
    setExtraSaving(true);
    try {
      await api.setLaundryExtraTrip(day, payload);
      await reload();
      setExtraOpen(false);
    } catch (err) {
      showError(`Impossible d'enregistrer le voyage exceptionnel. ${err?.message || ''}`);
    } finally {
      setExtraSaving(false);
    }
  };

  const deleteExtra = async () => {
    setConfirmDelete(false);
    try {
      await api.deleteLaundryExtraTrip(date);
      await reload();
    } catch (err) {
      showError(`Impossible de supprimer le voyage exceptionnel. ${err?.message || ''}`);
    }
  };

  const data = Object.keys(shown).length > 0 ? { ...entry, dropOff: { ...entry.dropOff, ...shown } } : entry;

  return (
    <>
      <LaundryDayCard
        data={data}
        inventoryAfter={entry.inventoryAfter}
        date={date}
        isSkipped={skipped}
        onToggleSkip={toggleSkip}
        manualAddition={entry.manualAddition}
        editing={editing && !skipped}
        onToggleEdit={toggleEdit}
        onChangeCount={changeCount}
        saveStatus={saveStatus}
        onOpenReservation={(id) => navigate(`/reservations/${id}`)}
        onEditExtra={receptionMode ? undefined : () => setExtraOpen(true)}
        onDeleteExtra={receptionMode ? undefined : () => setConfirmDelete(true)}
      />
      <LaundryExtraTripDialog
        open={extraOpen}
        mode="edit"
        date={date}
        current={entry.extraTrip}
        saving={extraSaving}
        onClose={() => setExtraOpen(false)}
        onSave={saveExtra}
      />
      <ConfirmDialog
        open={confirmDelete}
        title="Supprimer ce voyage exceptionnel ?"
        message="Le linge de cette date retournera dans le calcul du voyage suivant."
        confirmLabel="Supprimer"
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteExtra}
      />
    </>
  );
}
