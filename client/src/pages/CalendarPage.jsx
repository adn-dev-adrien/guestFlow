import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router';
import {
  Box, Typography, Chip, Collapse, Stack,
  useMediaQuery, useTheme,
} from '@mui/material';
import PageActionBar from '../components/PageActionBar';
import CumulativeMonthCalendar, { CALENDAR_MIN_WIDTH } from '../components/CumulativeMonthCalendar';
import InfiniteMonthScroller from '../components/InfiniteMonthScroller';
import CalendarMonthGrid from '../components/CalendarMonthGrid';
import CalendarDayAgenda from '../components/CalendarDayAgenda';
import CalendarDayCell from '../components/CalendarDayCell';
import CalendarNoteDialog from '../components/CalendarNoteDialog';
import PlanningLegendToggle from '../components/PlanningLegendToggle';
import { useToast } from '../components/DialogProvider';
import { calendarApi } from '../services/calendarApi';
import { catalogueApi } from '../services/catalogueApi';
import { devisApi } from '../services/devisApi';
import { reservationsApi } from '../services/reservationsApi';
import useDayMarkers from '../hooks/useDayMarkers';
import useMonthDataCache from '../hooks/useMonthDataCache';
import { loadMonthStamps } from '../utils/monthStamps';
import useCheckOnReturn, { CALENDAR_CHECK_INTERVAL_MS } from '../hooks/useCheckOnReturn';
import useServerToday from '../hooks/useServerToday';
import { getDayOccupancyConflictMessage, getRangeOccupancyConflictInfo } from '../utils/reservationConflicts';
import { withFrom } from '../utils/navigation';
import { formatDate, shiftDate, CLEANING_COLOR } from '../utils/calendarVisuals';
import { monthGridRange } from '../utils/calendarLayout';
import { localIsoToday } from '../utils/isoDay';
import { CLOSURES_PATH } from '../constants/closuresPath';

const NOTE_MAX_LENGTH = 50;

const ALL = 'all';
const planningDayUrl = (date, propertyId) => `/planning?date=${date}${propertyId ? `&logement=${propertyId}` : ''}`;

// The month a deep link asks for: `?focusStartDate=…` (the middle of the stay), else `?year=&month=`.
function monthFromParams(searchParams) {
  const focusStartDate = searchParams.get('focusStartDate');
  const focusEndDate = searchParams.get('focusEndDate');
  if (focusStartDate) {
    const start = new Date(`${focusStartDate}T00:00:00`);
    const end = focusEndDate ? new Date(`${focusEndDate}T00:00:00`) : null;
    if (!Number.isNaN(start.getTime())) {
      let focus = start;
      if (end && !Number.isNaN(end.getTime()) && end > start) {
        focus = new Date(start);
        focus.setDate(focus.getDate() + Math.floor((end.getTime() - start.getTime()) / (2 * 86400000)));
      }
      return { year: focus.getFullYear(), month: focus.getMonth() };
    }
  }
  const y = searchParams.get('year');
  const m = searchParams.get('month');
  if (y && m !== null && Number.isFinite(Number(y)) && Number.isFinite(Number(m))) return { year: Number(y), month: Number(m) };
  return null;
}

/**
 * « Occupation » — the planning's month view (specs/planning/planning-two-views.md rule 5): the calendar of one logement, or the
 * cumulative month of all of them. The planning page owns the bar's tabs and the property filter and passes them as `bar`;
 * `propertyId` is the filter's choice (`null` = all the logements).
 */
export default function CalendarPage({ bar, propertyId }) {
  const { showSuccess, showError } = useToast();
  const [searchParams] = useSearchParams();
  // The day dots and their legend come from plugin modules — the school-holiday zones
  // (specs/plugins/plugins-phase-1-sdk.md rule 13).
  const { markersFor, legend: markerLegend } = useDayMarkers();
  const navigate = useNavigate();
  const [legendOpen, setLegendOpen] = useState(false);

  const selectedProp = propertyId || '';
  const [selectedProperty, setSelectedProperty] = useState(null);
  const [publicHolidays, setPublicHolidays] = useState(() => new Set());
  const [noteEdits, setNoteEdits] = useState({});

  const [dragStartDate, setDragStartDate] = useState(null);
  const [dragEndDate, setDragEndDate] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  const [noteDialogOpen, setNoteDialogOpen] = useState(false);
  const [noteDialogDate, setNoteDialogDate] = useState('');
  const [noteDialogText, setNoteDialogText] = useState('');

  const blockedSelectionMessageRef = useRef('');
  // The month under the sticky title: the new-reservation / fiche links come back to it, and switching
  // between « Tous » and a logement opens on it.
  const visibleMonthRef = useRef(null);

  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const today = useServerToday() || localIsoToday();

  // ---------- DATA LOADING ----------
  // One month of one logement: the shared calendar read (stays + closures), its notes, its devis
  // (a cosmetic overlay: a failure degrades silently) and its occupied dates. Occupied dates are an
  // ANTI-OVERBOOKING input (drag-select guards) — a failure must surface as a failed month, not silently
  // allow selecting an actually-blocked range (specs/design-system/ds-sweep-planning.md rule 9).
  const loadPropertyMonth = useCallback(async (year, month, signal) => {
    const { from, to } = monthGridRange(year, month);
    const [calendar, notes, devis, occupied] = await Promise.all([
      calendarApi.getCalendar({ from, to, propertyId: selectedProp, signal }),
      calendarApi.getCalendarNotes(selectedProp, from, to),
      devisApi.getDevis({ propertyId: selectedProp, from, to }).catch(() => []),
      // specs/pricing/establishment-closures.md rule 20 — the endpoint's `to` is exclusive: the grid's last cell included.
      reservationsApi.getOccupiedDates(selectedProp, from, shiftDate(to, 1)),
    ]);
    return {
      ...calendar,
      notes: Object.fromEntries((notes || []).map((n) => [n.date, n.note])),
      devis: (devis || []).filter((d) => d.status !== 'converted'),
      occupiedDates: occupied || [],
    };
  }, [selectedProp]);
  const loadStamps = useCallback((months, signal) => loadMonthStamps(months, { propertyId: selectedProp, signal }), [selectedProp]);
  const cache = useMonthDataCache(selectedProp || ALL, loadPropertyMonth, { loadStamps });
  useCheckOnReturn(cache.check, CALENDAR_CHECK_INTERVAL_MS);

  // Everything the loaded months know, merged: the cells, the drag guards and the conflict hints read it.
  const loaded = useMemo(() => {
    const stays = new Map();
    const closures = new Map();
    const devis = new Map();
    const notes = {};
    const occupied = new Set();
    Object.values(cache.entries).forEach((entry) => {
      if (entry.status !== 'ready') return;
      entry.data.stays.forEach((st) => stays.set(st.key ?? st.id, st));
      entry.data.closures.forEach((c) => closures.set(c.id, c));
      entry.data.devis.forEach((d) => devis.set(d.id, d));
      Object.assign(notes, entry.data.notes);
      entry.data.occupiedDates.forEach((d) => occupied.add(d));
    });
    return {
      reservations: [...stays.values()],
      closures: [...closures.values()],
      devisList: [...devis.values()],
      calendarNotes: notes,
      occupiedDates: [...occupied],
    };
  }, [cache.entries]);
  const { reservations, closures, devisList, occupiedDates } = loaded;
  const calendarNotes = useMemo(() => {
    const merged = { ...loaded.calendarNotes };
    Object.entries(noteEdits).forEach(([date, text]) => { if (text) merged[date] = text; else delete merged[date]; });
    return merged;
  }, [loaded.calendarNotes, noteEdits]);

  // Public holidays are server-computed; fetch them for the years of the loaded months.
  const visibleYearsKey = useMemo(() => {
    // « Tous » reads its months elsewhere (the cumulative scroller): the years around today are always asked, so « férié » shows there too.
    const thisYear = Number(localIsoToday().slice(0, 4));
    const years = new Set([thisYear - 1, thisYear, thisYear + 1].map(String));
    Object.values(cache.entries).forEach((entry) => {
      if (entry.status === 'ready') { years.add(entry.data.from.slice(0, 4)); years.add(entry.data.to.slice(0, 4)); }
    });
    return [...years].sort().join(',');
  }, [cache.entries]);
  useEffect(() => {
    let cancelled = false;
    const years = visibleYearsKey.split(',').filter(Boolean).map(Number);
    if (years.length === 0) return undefined;
    calendarApi.getPublicHolidays(years)
      .then((list) => { if (!cancelled) setPublicHolidays(new Set((list || []).map((h) => h.date))); })
      .catch(() => { if (!cancelled) setPublicHolidays(new Set()); });
    return () => { cancelled = true; };
  }, [visibleYearsKey]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedProp) { setSelectedProperty(null); return undefined; }
    catalogueApi.getProperty(selectedProp)
      .then((prop) => { if (!cancelled) setSelectedProperty(prop); })
      .catch(() => { if (!cancelled) setSelectedProperty(null); });
    return () => { cancelled = true; };
  }, [selectedProp]);

  // ---------- PROPERTY SELECTION / NAVIGATION ----------
  useEffect(() => { setNoteEdits({}); }, [selectedProp]);

  // A link from the home names a stay to open (`?reservationId=`).
  useEffect(() => {
    const resId = searchParams.get('reservationId');
    if (resId) handleReservationClick(resId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- DERIVED RENDER INPUTS ----------
  const cleaningHours = selectedProperty ? (selectedProperty.cleaningHours ?? 3) : 3;
  const urlMonth = useMemo(() => monthFromParams(searchParams), [searchParams]);
  // A link that names a month moves the view there; otherwise the month in view stays across a switch.
  const scrollerKey = searchParams.toString();
  const openingMonth = urlMonth || visibleMonthRef.current || undefined;

  // ---------- DRAG-TO-SELECT ----------
  const getDaySelectionConflictMessage = (dateStr) =>
    getDayOccupancyConflictMessage({ dateStr, today, occupiedDates, reservations });

  const getRangeSelectionConflictMessage = (startDate, endDate) =>
    getRangeOccupancyConflictInfo({ startDate, endDate, occupiedDates, reservations })?.message || '';

  const isInDragRange = (day, y, m) => {
    if (!dragStartDate || !dragEndDate) return false;
    const dateStr = formatDate(y, m, day);
    const min = dragStartDate < dragEndDate ? dragStartDate : dragEndDate;
    const max = dragStartDate < dragEndDate ? dragEndDate : dragStartDate;
    return dateStr >= min && dateStr <= max;
  };

  const isDayFullyBlocked = (day, y, m) => occupiedDates.includes(formatDate(y, m, day));
  const hasArrivalOnDay = (day, y, m) => reservations.some((r) => r.startDate === formatDate(y, m, day));

  const handleMouseDown = async (day, y, m) => {
    const dateStr = formatDate(y, m, day);
    const conflictMessage = getDaySelectionConflictMessage(dateStr);
    if (conflictMessage) {
      showError(conflictMessage);
      return;
    }
    blockedSelectionMessageRef.current = '';
    setDragStartDate(dateStr);
    setDragEndDate(dateStr);
    setIsDragging(true);
  };

  const handleMouseEnter = (day, y, m) => {
    if (!isDragging || !dragStartDate) return;
    const dateStr = formatDate(y, m, day);
    // Walk from dragStartDate to dateStr, clamping at obstacles
    const start = new Date(dragStartDate);
    const target = new Date(dateStr);
    let clamped = dateStr;
    if (target >= start) {
      const cursor = new Date(start);
      cursor.setDate(cursor.getDate() + 1);
      while (cursor <= target) {
        const cy = cursor.getFullYear(), cm = cursor.getMonth(), cd = cursor.getDate();
        if (isDayFullyBlocked(cd, cy, cm)) {
          blockedSelectionMessageRef.current = getDaySelectionConflictMessage(formatDate(cy, cm, cd));
          cursor.setDate(cursor.getDate() - 1);
          clamped = formatDate(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
          break;
        }
        if (hasArrivalOnDay(cd, cy, cm)) {
          blockedSelectionMessageRef.current = 'Ce logement est déjà réservé pour ces dates.';
          clamped = formatDate(cy, cm, cd);
          break;
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    } else {
      const cursor = new Date(start);
      cursor.setDate(cursor.getDate() - 1);
      while (cursor >= target) {
        const cy = cursor.getFullYear(), cm = cursor.getMonth(), cd = cursor.getDate();
        if (isDayFullyBlocked(cd, cy, cm) || hasArrivalOnDay(cd, cy, cm)) {
          blockedSelectionMessageRef.current = getDaySelectionConflictMessage(formatDate(cy, cm, cd)) || 'Ce logement est déjà réservé pour ces dates.';
          cursor.setDate(cursor.getDate() + 1);
          clamped = formatDate(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
          break;
        }
        cursor.setDate(cursor.getDate() - 1);
      }
    }
    setDragEndDate(clamped);
  };

  // The link back to this page from a fiche: same logement, same month.
  const backUrl = () => {
    const month = visibleMonthRef.current || { year: new Date().getFullYear(), month: new Date().getMonth() };
    const fromParams = new URLSearchParams({ vue: 'occupation' });
    if (selectedProp) fromParams.set('logement', String(selectedProp));
    fromParams.set('year', String(month.year));
    fromParams.set('month', String(month.month));
    return `/planning?${fromParams.toString()}`;
  };

  const openNewReservation = async (startDate, endDate) => {
    const conflictMessage = getRangeSelectionConflictMessage(startDate, endDate);
    if (conflictMessage) {
      showError(conflictMessage);
      return;
    }
    navigate(withFrom(`/reservations/new?propertyId=${selectedProp}&startDate=${startDate}&endDate=${endDate}`, backUrl()));
  };

  const handleMouseUp = async () => {
    if (!isDragging || !dragStartDate || !dragEndDate) return;
    setIsDragging(false);
    const minDate = dragStartDate < dragEndDate ? dragStartDate : dragEndDate;
    const maxDate = dragStartDate < dragEndDate ? dragEndDate : dragStartDate;
    const endDate = minDate === maxDate ? shiftDate(maxDate, 1) : maxDate;
    if (blockedSelectionMessageRef.current) {
      const message = blockedSelectionMessageRef.current;
      blockedSelectionMessageRef.current = '';
      showError(message);
      return;
    }
    await openNewReservation(minDate, endDate);
  };

  const handleReservationClick = (rawResId) => {
    if (isDragging) return;
    navigate(withFrom(`/reservations/${rawResId}`, backUrl()));
  };

  // ---------- CALENDAR NOTES ----------
  const handleOpenNoteDialog = (dateStr) => {
    setNoteDialogDate(dateStr);
    setNoteDialogText(calendarNotes[dateStr] || '');
    setNoteDialogOpen(true);
  };

  const handleSaveNote = async () => {
    if (!selectedProp || !noteDialogDate) return;
    try {
      await calendarApi.upsertCalendarNote(selectedProp, noteDialogDate, noteDialogText);
      setNoteEdits((prev) => ({ ...prev, [noteDialogDate]: noteDialogText.trim() }));
      setNoteDialogOpen(false);
      showSuccess('Note enregistrée.');
    } catch (e) {
      showError(e.message || "Impossible d'enregistrer la note.");
    }
  };

  const handleDeleteNote = async () => {
    try {
      await calendarApi.deleteCalendarNote(selectedProp, noteDialogDate);
      setNoteEdits((prev) => ({ ...prev, [noteDialogDate]: '' }));
      setNoteDialogOpen(false);
      showSuccess('Note supprimée.');
    } catch (e) {
      showError(e.message || 'Impossible de supprimer la note.');
    }
  };

  // ---------- RENDER ----------
  // planning-two-views rule 18 — a closure bar opens the closure in its settings section.
  const openClosure = (closureId) => navigate(withFrom(`${CLOSURES_PATH}/fermetures?ouvrir=${closureId}`, backUrl()));
  const goToDevis = (devisId) => navigate(`/reservations/new?mode=devis&devisId=${devisId}`);
  const dayHref = (date) => planningDayUrl(date, selectedProp);
  const openDay = (date) => navigate(dayHref(date));
  const renderCell = (d, y, m, outside) => (
    <CalendarDayCell
      key={formatDate(y, m, d)}
      day={d} y={y} m={m} outside={outside}
      reservations={reservations}
      devisList={devisList}
      closures={closures}
      selectedProp={selectedProp}
      calendarNotes={calendarNotes}
      publicHolidays={publicHolidays}
      markersFor={markersFor}
      today={today}
      cleaningHours={cleaningHours}
      inDrag={isInDragRange(d, y, m)}
      isDragging={isDragging}
      onReservationClick={handleReservationClick}
      onMouseDown={handleMouseDown}
      onMouseEnter={handleMouseEnter}
      onOpenNote={handleOpenNoteDialog}
      onOpenNewReservation={openNewReservation}
      onDevisClick={goToDevis}
      onClosureClick={openClosure}
      dayHref={dayHref}
      onOpenDay={openDay}
    />
  );

  const renderPropertyMonth = ({ year, month, data }) => (isMobile ? (
    <CalendarDayAgenda
      year={year}
      month={month}
      today={today}
      stays={data ? data.stays : []}
      closures={data ? data.closures : []}
      devisList={data ? data.devis : []}
      selectedProp={selectedProp}
      calendarNotes={calendarNotes}
      publicHolidays={publicHolidays}
      markersFor={markersFor}
      onReservationClick={handleReservationClick}
      onDevisClick={goToDevis}
      onClosureClick={openClosure}
      onOpenNewReservation={openNewReservation}
      onOpenNote={handleOpenNoteDialog}
      dayHref={dayHref}
      onOpenDay={openDay}
    />
  ) : (
    <CalendarMonthGrid
      year={year}
      month={month}
      stays={data ? data.stays : []}
      closures={data ? data.closures : []}
      renderCell={renderCell}
      onReservationClick={handleReservationClick}
      onClosureClick={openClosure}
    />
  ));

  return (
    <Box>
      <PageActionBar
        title="Planning"
        tabs={bar.tabs}
        actionsBefore={[{ node: bar.filter }]}
      />

      {selectedProp ? (
        <Box
          onMouseUp={handleMouseUp}
          onMouseLeave={() => isDragging && setIsDragging(false)}
        >
          <InfiniteMonthScroller
            key={scrollerKey}
            cache={cache}
            initialMonth={openingMonth}
            onVisibleMonthChange={(month) => { visibleMonthRef.current = month; }}
            todaySelector="[data-today='true']"
            toolbarEnd={(!isMobile || markerLegend.length > 0) ? <PlanningLegendToggle open={legendOpen} onToggle={() => setLegendOpen((v) => !v)} controls="property-calendar-legend" /> : null}
            belowToolbar={(
              <Collapse in={legendOpen} unmountOnExit>
                <Stack id="property-calendar-legend" direction="row" sx={{ flexWrap: 'wrap', gap: 1.5, mb: 1.5, alignItems: 'center' }}>
                  {!isMobile && <Chip label="Ménage" size="small" sx={{ bgcolor: CLEANING_COLOR, color: 'common.white' }} />}
                  {markerLegend.map(({ key, color, label }) => (
                    <Stack key={key} direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                      <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color }} />
                      <Typography variant="caption" color="text.secondary">{label}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Collapse>
            )}
            minWidth={{ xs: 'auto', sm: CALENDAR_MIN_WIDTH }}
            renderMonth={renderPropertyMonth}
          />
        </Box>
      ) : (
        <CumulativeMonthCalendar
          key={scrollerKey}
          initialMonth={openingMonth}
          onVisibleMonthChange={(month) => { visibleMonthRef.current = month; }}
          onReservationClick={handleReservationClick}
          onItemClick={(path) => navigate(withFrom(path, backUrl()))}
          onClosureClick={openClosure}
          publicHolidays={publicHolidays}
          markersFor={markersFor}
          markerLegend={markerLegend}
          onCreateReservation={(startDate) => {
            navigate(withFrom(`/reservations/new?startDate=${startDate}`, backUrl()));
          }}
          dayHref={dayHref}
          onOpenDay={openDay}
        />
      )}

      <CalendarNoteDialog
        open={noteDialogOpen}
        date={noteDialogDate}
        text={noteDialogText}
        maxLength={NOTE_MAX_LENGTH}
        hasNote={!!calendarNotes[noteDialogDate]}
        onChangeText={setNoteDialogText}
        onSave={handleSaveNote}
        onDelete={handleDeleteNote}
        onClose={() => setNoteDialogOpen(false)}
      />
    </Box>
  );
}
