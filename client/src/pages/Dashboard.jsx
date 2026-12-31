import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Box, Alert, Stack } from '@mui/material';
import PageActionBar from '../components/PageActionBar';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import CumulativeMonthCalendar from '../components/CumulativeMonthCalendar';
import AttentionInbox, { AttentionPinned, LegacyPluginAlerts } from '../components/AttentionInbox';
import useAttention from '../hooks/useAttention';
import { useToast } from '../components/DialogProvider';
import { withFrom } from '../utils/navigation';
import { useAuth } from '../hooks/useAuth';
import { ADMIN, isReceptionOnly, userHasRole } from '../constants/roles';
import { usePlugin } from '../hooks/usePlugins';
import { useSlot } from '../plugins/sdk/useSlot';
import Slot from '../plugins/sdk/Slot';
import { SAS } from '../constants/plugins';
import { calendarApi } from '../services/calendarApi';
import { reservationsApi } from '../services/reservationsApi';
import useServerToday from '../hooks/useServerToday';
import NextArrivalBlock from '../components/NextArrivalBlock';
import UpcomingEventsList from '../components/UpcomingEventsList';
import StaysInProgressList from '../components/StaysInProgressList';
import SasLaunchButton from '../components/SasLaunchButton';
import StayEventBody, { bedsLabel } from '../components/StayEventBody';
import DaySummaryStrip from '../components/DaySummaryStrip';
import DashboardKeyFigures from '../components/DashboardKeyFigures';

// specs/planning/dashboard-on-site-list-and-phone-scroll.md rules 1-2 — on a phone the calendar leaves part of the screen
// to the page above it, where a swipe goes back up.
const PHONE_CALENDAR_HEIGHT = { height: 'calc((100dvh - var(--gf-page-bar-bottom, 64px)) * 0.65)', withoutDvh: '50vh' };

export default function Dashboard() {
  const navigate = useNavigate();
  const { showError } = useToast();
  const { user } = useAuth();
  // specs/sas/reception-role-checkin-only.md §3.3 — a reception-only user gets a reduced, finance-free
  // home: arrivals/departures lists only (no Paiements column, no attention subjects, no month
  // calendar). Its only door is the SAS button of a tile (specs/planning/dashboard-events-fiche-and-sas.md rule 7).
  const receptionMode = isReceptionOnly(user);
  // What asks for the operator, counted and ordered by the server (specs/planning/shell-and-home-day-first.md §3.B).
  // An admin read: any other role makes no call (it would collect a 403).
  const showAttention = userHasRole(user, ADMIN) && !receptionMode;
  const attention = useAttention({ enabled: showAttention });
  // A reception account only acts through the SAS: without it (outside the plan, failed) the home says so.
  const sasOn = usePlugin(SAS);
  // The server's date (specs/design-system/ds-sweep-planning.md rule 28); nothing loads before it is known, and the
  // lists load again when it moves on (specs/planning/dashboard-planning-scroll.md rule 7).
  const todayStr = useServerToday();
  // specs/planning/dashboard-upcoming-events.md rule 6 — the plugins' own events (the bath outside a stay, a session on a stay) draw their tiles themselves.
  const eventKinds = useSlot('dashboard.events');
  const [events, setEvents] = useState([]);
  const [nextArrival, setNextArrival] = useState(null);
  const [inProgress, setInProgress] = useState([]);
  const [daySummary, setDaySummary] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  // Rule 6 — a stay's SAS opens over the home, in the same slot the Planning uses.
  const [sas, setSas] = useState(null);

  // Rule 13 — a tick updates its tile in place (the list is not reordered until the next load).
  const updateStay = (r, kind, updates) => {
    const doneField = kind === 'arrival' ? 'checkInDone' : 'checkOutDone';
    setEvents((prev) => prev.map((event) => (
      event.reservation && event.reservation.id === r.id && event.kind === kind
        ? { ...event, reservation: { ...event.reservation, ...updates }, done: Boolean(updates[doneField] ?? event.reservation[doneField]) }
        : event
    )));
  };

  const handleToggleStatus = async (r, kind, field) => {
    const value = !r[field];
    try {
      await reservationsApi.markPayment(r.id, { [field]: value });
      updateStay(r, kind, { [field]: value });
    } catch (e) {
      showError(e.message || 'Impossible de mettre à jour le statut.');
    }
  };

  // Checking "Arrivé" also auto-sets "Prêt" if not already set
  const handleCheckInDone = async (r) => {
    const newDone = !r.checkInDone;
    const updates = { checkInDone: newDone };
    if (newDone && !r.checkInReady) updates.checkInReady = true;
    try {
      await reservationsApi.markPayment(r.id, updates);
      updateStay(r, 'arrival', updates);
    } catch (e) {
      showError(e.message || 'Impossible de mettre à jour le statut.');
    }
  };

  // Only the latest load paints: the server's day moving on when the page comes back to the foreground,
  // or « Réessayer », can answer out of order (specs/planning/upcoming-reservations-cards.md rule 9).
  const loadSeq = useRef(0);
  const loadDashboardData = async () => {
    const seq = ++loadSeq.current;
    const isCurrent = () => seq === loadSeq.current;
    try {
      const data = await calendarApi.getPlanningToday();
      if (!isCurrent()) return;
      setEvents(data.events);
      setNextArrival(data.nextArrival);
      setInProgress(data.inProgress || []);
      setDaySummary(data.daySummary || []);
      setLoadError(false);
    } catch (e) {
      if (isCurrent()) setLoadError(true);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  useEffect(() => {
    if (todayStr) loadDashboardData();
  }, [todayStr, reloadNonce]); // eslint-disable-line

  const openReservation = (r) => navigate(withFrom(`/reservations/${r.id}`, '/'));

  // A plugin's tile (rule 6): drawn by the slot contribution the server names, which owns its click.
  const pluginTile = (event) => {
    const contribution = eventKinds.find((c) => c.pluginId === event.pluginId && c.key === event.slotKey);
    if (!contribution) return null;
    const Tile = contribution.Tile;
    return (
      <Suspense fallback={null} key={event.key}>
        <Tile event={event} receptionMode={receptionMode} onChanged={() => setReloadNonce((n) => n + 1)} />
      </Suspense>
    );
  };

  const renderEvent = (event) => {
    if (event.pluginId) return pluginTile(event);
    const r = event.reservation;
    return (
      <StayEventBody
        key={event.key}
        kind={event.kind}
        reservation={r}
        time={event.time}
        done={event.done}
        receptionMode={receptionMode}
        onOpen={receptionMode ? undefined : () => openReservation(r)}
        action={event.sas && (
          <SasLaunchButton
            compact
            side={event.sas.side}
            done={event.sas.done}
            lock={event.sas.lock}
            onOpen={() => setSas({ reservationId: r.id, mode: event.sas.side })}
          />
        )}
        onToggle={(stay, field) => handleToggleStatus(stay, event.kind, field)}
        onCheckInDone={handleCheckInDone}
      />
    );
  };

  return (
    <Box>
      <PageActionBar title="Tableau de bord" />

      {/* specs/planning/shell-and-home-day-first.md rules 1–3 and dashboard-ical-new-reservations rule 21: the pinned subjects then « À traiter »
          sit right under the key figures, without waiting for the day's lists nor failing with them. Under the page bar, the day in four
          counts (reception too) and the month's two figures (an admin read: any other role makes no request) — specs/planning/dashboard-day-strip-and-key-figures.md. */}
      {!loadError && !loading && <DaySummaryStrip summary={daySummary} onOpenStay={(id) => openReservation({ id })} />}
      {/* What a plugin keeps in sight for the whole team, reception included, whatever the day lists do (specs/plugins/plugins-phase-1-sdk.md rule 13). */}
      <Slot name="dashboard.status" />
      {showAttention && <DashboardKeyFigures />}
      {showAttention && <AttentionPinned subjects={attention.pinned} />}
      {/* Plugin packages older than SDK 1.4.0 keep their own alert (rule 22). */}
      {showAttention && attention.loaded && <LegacyPluginAlerts declared={attention.declared} />}
      {showAttention && <AttentionInbox items={attention.items} total={attention.total} unavailableLabel={attention.unavailableLabel} />}

      {loadError ? (
        <ErrorAlert message="Impossible de charger le tableau de bord." onRetry={() => setReloadNonce((n) => n + 1)} sx={{ mb: 3 }} />
      ) : loading ? (
        <LoadingState label="Chargement du tableau de bord…" />
      ) : (
        <>
          {/* The day's events in ONE list (specs/planning/dashboard-upcoming-events.md): the stays' departures and
              arrivals of today and the bath of the week, in the order the server gives. */}
          <Stack spacing={3} sx={{ mb: 3 }}>
            {receptionMode && !sasOn && (
              <Alert severity="info">Arrivées et départs guidés indisponibles pour le moment.</Alert>
            )}
            <UpcomingEventsList
              events={events}
              renderEvent={renderEvent}
              after={nextArrival && (
                <NextArrivalBlock
                  nextArrival={nextArrival}
                  bedsLabel={bedsLabel}
                  onOpen={receptionMode ? undefined : openReservation}
                />
              )}
            />
            <StaysInProgressList stays={inProgress} onOpen={receptionMode ? undefined : openReservation} />
          </Stack>

          <Slot
            name="sas.dialog"
            open={!!sas}
            reservationId={sas?.reservationId}
            mode={sas?.mode || 'arrival'}
            onClose={() => setSas(null)}
            onDone={() => { setSas(null); setReloadNonce((n) => n + 1); }}
            canOpenReservation={!receptionMode}
          />

          {/* Cumulative month calendar — the SAME component as the Calendrier page (no duplication).
              Hidden for reception (finance-free home is arrivals/departures only, §3.3). */}
          {!receptionMode && (
            <CumulativeMonthCalendar
              openOnCurrentWeek
              phoneHeight={PHONE_CALENDAR_HEIGHT}
              onReservationClick={(id) => navigate(withFrom(`/reservations/${id}`, '/'))}
              onItemClick={(path) => navigate(withFrom(path, '/'))}
              onCreateReservation={(startDate) => navigate(withFrom(`/reservations/new?startDate=${startDate}`, '/'))}
            />
          )}
        </>
      )}
    </Box>
  );
}
