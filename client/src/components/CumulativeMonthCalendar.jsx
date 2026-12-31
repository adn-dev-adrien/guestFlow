/**
 * CumulativeMonthCalendar — one calendar cumulating EVERY logement
 * (specs/planning/cumulative-month-calendar.md, amended by specs/planning/calendar-property-parity.md). Each stay is a solid
 * bar in its platform colour spanning its days, split per week row; a stay that is over fades to a soft
 * tint with a stripe of that colour. Bars are **grouped by logement**: within a week the lanes are
 * organised per property, and a closure of one logement is a hatched bar in its logement's lane group
 * with the same half-day edges as a stay. A closure of every logement hatches whole day columns.
 * Months are stacked in an `InfiniteMonthScroller`, loaded once each from `GET /api/calendar`.
 * Plugins add dated, timed items through the slot `calendar.items` (specs/planning/calendar-bath-sessions.md): each
 * month loads them beside the stays, they are drawn as pills under the stay lanes (a row of the chronological list on a phone).
 * Render-only: the set of stays, their labels, colours and past flag come from the server.
 *
 * Props:
 *   onReservationClick(id)        — open the reservation fiche.
 *   onCreateReservation(dateStr)  — empty-day click → new reservation prefilled with that date.
 *   onClosureClick?(closureId)    — open a closure (administrator): its bars, its week label and its phone row become buttons;
 *                                   absent (the dashboard), they stay inert (planning-two-views rule 18).
 *   publicHolidays? (Set of YYYY-MM-DD) / markersFor?(dateStr) / markerLegend? — the « férié » word and the plugins' day dots in the day's band, as the
 *                                   logement grid draws them (planning-two-views rule 19); absent (the dashboard), none is drawn.
 *   onItemClick(path)             — open the fiche of a session item (a plugin's `calendar.items` contribution).
 *   dayHref?(dateStr) / onOpenDay?(dateStr) — the day number of the month grid becomes a link to that day in « À faire »
 *                                   (specs/planning/planning-two-views.md rule 6).
 *   initialMonth? / onVisibleMonthChange? — forwarded to the scroller.
 *   openOnCurrentWeek?            — open (and « Aujourd'hui ») on the week in progress rather than the first
 *                                   week of the month; on a phone, on the first stay not yet over (Dashboard).
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Box, Typography, Button, Stack, Tooltip, Chip, Collapse, useMediaQuery, useTheme } from '@mui/material';
import PlanningLegendToggle from './PlanningLegendToggle';
import { alpha } from '@mui/material/styles';
import { calendarApi } from '../services/calendarApi';
import { useSlot } from '../plugins/sdk/useSlot';
import InfiniteMonthScroller from './InfiniteMonthScroller';
import useMonthDataCache from '../hooks/useMonthDataCache';
import { loadMonthStamps } from '../utils/monthStamps';
import useCheckOnReturn, { CALENDAR_CHECK_INTERVAL_MS } from '../hooks/useCheckOnReturn';
import { formatPlatformLabel, normalizePlatformKey } from '../constants/platforms';
import { barTint, closureHatch } from '../utils/calendarVisuals';
import { buildMonthLayout, monthGridRange, monthItems, normalizeItems, closedRange, closureLabel, frRange } from '../utils/calendarLayout';
import useServerToday from '../hooks/useServerToday';
import DayNumberLink from './DayNumberLink';
import { localIsoToday } from '../utils/isoDay';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const CURRENT_WEEK_SELECTOR = "[data-current-week='true']";
// Sticks under each month title, so the day names stay readable whichever week is in view.
const WEEKDAY_HEADER = (
  <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', py: 0.5 }}>
    {WEEKDAYS.map((d) => (
      <Typography key={d} variant="caption" sx={{ textAlign: 'center', fontWeight: 700, color: 'text.secondary' }}>{d}</Typography>
    ))}
  </Box>
);
const BAR_H = 22;      // px per lane
const BAR_VISIBLE_H = 18;
const HEADER_H = 24;   // px for the day-number band
const PILL_H = 18;     // px per session pill
const PILL_STEP = 20;
const PILLS_GAP = 5;   // the thin separator and its breathing room between the stay lanes and the pills
// Seven ~80 px days: the 720 it used to be hid Sunday behind a scroller next to the drawer at 900
// (2026-10-27 audit). Exported for the test that pins it under the md content width.
export const CALENDAR_MIN_WIDTH = 560;
function stayBarSx(item) {
  return item.past
    ? { bgcolor: barTint(item.color), color: 'text.primary', boxShadow: `inset 3px 0 0 ${item.color}`, '&:hover': { bgcolor: alpha(item.color, 0.24) } }
    : { bgcolor: item.color, color: item.textColor, '&:hover': { filter: 'brightness(0.92)' } };
}

// specs/planning/calendar-bath-sessions.md rule 3 — « title · day date startTime–endTime · label — sublabel ».
function sessionAria(it) {
  const day = new Date(`${it.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return `${it.title} · ${day} ${it.startTime}–${it.endTime} · ${it.label}${it.sublabel ? ` — ${it.sublabel}` : ''}`;
}

// Same soft tint for every session; a past one fades like a past stay.
const sessionTint = (theme) => alpha(theme.palette.info.main, 0.14);

function closureBarLabel(item) {
  return `${closureLabel(item)} — ${item.label}, ${closedRange(item)}`;
}

function MonthBlock({ year, month, data, todayStr, isMobile, onReservationClick, onCreateReservation, onItemClick, onClosureClick, publicHolidays, markersFor, onRetry, dayHref, onOpenDay }) {
  const theme = useTheme();
  const hatch = closureHatch(theme);
  const items = useMemo(() => normalizeItems(data && data.stays, data && data.closures), [data]);
  const sessions = (data && data.sessions) || [];
  const { weeks } = useMemo(
    () => (isMobile ? { weeks: [] } : buildMonthLayout(year, month, items, todayStr, sessions)),
    [year, month, items, todayStr, isMobile, sessions],
  );
  const list = useMemo(() => (isMobile ? monthItems(year, month, items, sessions) : []), [year, month, items, isMobile, sessions]);
  const openItem = (it) => { if (it.path && onItemClick) onItemClick(it.path); };
  const closureProps = (it, label) => (onClosureClick ? {
    role: 'button', 'aria-label': label, tabIndex: 0,
    onClick: (e) => { e.stopPropagation(); onClosureClick(it.closureId); },
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onClosureClick(it.closureId); } },
  } : {});
  const sessionKeyDown = (it) => (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openItem(it); }
  };
  // Rule 9 — a failed session load never blocks the stays: they are drawn, and this line says what is missing.
  const failure = data && data.sessionsFailed ? (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 0.5 }} role="alert">
      <Typography variant="caption" color="text.secondary">Les séances n'ont pas pu être chargées.</Typography>
      <Button size="small" variant="text" onClick={onRetry} sx={{ minHeight: 32, '@media (pointer: coarse)': { minHeight: 44 } }}>Réessayer</Button>
    </Stack>
  ) : null;
  // A stay spans two month lists; only the block of today's month marks where « now » starts.
  const isTodayMonth = todayStr.slice(0, 7) === `${year}-${String(month + 1).padStart(2, '0')}`;
  // A closure's endDate is its first open day; a stay's is its departure, which still counts today.
  const notOver = (it) => (it.kind === 'closure' ? it.endDate > todayStr : it.endDate >= todayStr);
  const firstCurrentKey = isTodayMonth ? (list.find(notOver) || {}).key : undefined;

  // Phone = a readable agenda list (one row per stay / closure / session), in date order.
  if (isMobile) {
    return (
      <Box>
        {failure}
        {data && list.length === 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', py: 1 }}>Aucune réservation.</Typography>
        )}
        <Stack spacing={1} sx={{ mt: 1 }}>
          {list.map((it) => {
            const closure = it.kind === 'closure';
            if (it.kind === 'session') {
              const clickable = Boolean(it.path && onItemClick);
              return (
                <Box
                  key={`s-${it.key}`}
                  data-session={it.key}
                  data-agenda-row="true"
                  data-current-week={it.key === firstCurrentKey ? 'true' : undefined}
                  role={clickable ? 'button' : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  aria-label={sessionAria(it)}
                  onClick={() => openItem(it)}
                  onKeyDown={sessionKeyDown(it)}
                  sx={{
                    display: 'flex', alignItems: 'center', gap: 1, p: 1, borderRadius: 1,
                    borderLeft: '5px solid', borderColor: 'info.main', bgcolor: 'background.paper', boxShadow: 1,
                    cursor: clickable ? 'pointer' : 'default', minHeight: 48, opacity: it.past ? 0.55 : 1,
                    '&:active': clickable ? { bgcolor: 'action.selected' } : undefined,
                    '&:focus-visible': { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: 1 },
                  }}
                >
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{it.title}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{it.label}</Typography>
                  </Box>
                  <Stack spacing={0.25} sx={{ alignItems: 'flex-end', flexShrink: 0 }}>
                    <Typography variant="caption" sx={{ fontWeight: 600, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {`${new Date(`${it.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} · ${it.startTime}–${it.endTime}`}
                    </Typography>
                    {it.sublabel && (
                      <Chip
                        label={it.sublabel}
                        size="small"
                        sx={{ height: 20, fontSize: 11, fontWeight: 600, bgcolor: sessionTint(theme), color: 'info.dark', boxShadow: (t) => `inset 3px 0 0 ${t.palette.info.main}` }}
                      />
                    )}
                  </Stack>
                </Box>
              );
            }
            return (
              <Box
                key={it.key}
                data-agenda-row="true"
                data-past={!closure && it.past ? 'true' : undefined}
                data-current-week={it.key === firstCurrentKey ? 'true' : undefined}
                {...(closure ? closureProps(it, `${closureLabel(it)} — ${it.label}, ${closedRange(it)}`) : {})}
                onClick={closure ? closureProps(it).onClick : () => onReservationClick && onReservationClick(it.reservationId)}
                sx={{
                  display: 'flex', alignItems: 'center', gap: 1, p: 1, borderRadius: 1,
                  ...(closure
                    ? { bgcolor: 'background.paper', backgroundImage: hatch, border: '1px solid', borderColor: 'divider' }
                    : { borderLeft: '5px solid', borderColor: it.color, bgcolor: 'background.paper', boxShadow: 1 }),
                  // Rule 8bis — a stay that is over (`past`, rule 36 of calendar-property-parity) fades like a past session.
                  cursor: closure && !onClosureClick ? 'default' : 'pointer', minHeight: 48, opacity: !closure && it.past ? 0.55 : 1, '&:active': closure && !onClosureClick ? undefined : { bgcolor: 'action.selected' },
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                    {closure ? closureLabel(it) : (it.propertyName || 'Logement')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                    {closure ? it.label : it.guestLabel}
                  </Typography>
                </Box>
                <Stack spacing={0.25} sx={{ alignItems: 'flex-end', flexShrink: 0 }}>
                  <Typography variant="caption" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    {closure ? closedRange(it) : frRange(it.startDate, it.endDate)}
                  </Typography>
                  {!closure && (
                    <Chip
                      label={it.platformDisplay || formatPlatformLabel(it.platform)}
                      size="small"
                      sx={{ height: 20, fontSize: 11, fontWeight: 600, ...(it.past
                        ? { bgcolor: barTint(it.color), color: 'text.primary', boxShadow: `inset 3px 0 0 ${it.color}` }
                        : { bgcolor: it.color, color: it.textColor }) }}
                    />
                  )}
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{ mt: 0.5 }}>
      {failure}
      {weeks.map((week, wi) => {
        // A week closed everywhere keeps one line for its label under the stays.
        const globalLabelH = week.globalClosures.length > 0 ? 16 : 0;
        const lanesBottom = HEADER_H + Math.max(1, week.laneCount) * BAR_H;
        const pillsH = week.sessionRows > 0 ? PILLS_GAP + week.sessionRows * PILL_STEP : 0;
        const rowHeight = lanesBottom + pillsH + globalLabelH + 6;
        return (
          <Box
            key={wi}
            // A week across two months is drawn in both: only the block of today's month marks it.
            data-current-week={week.days.some((day) => day.isToday && day.inMonth) ? 'true' : undefined}
            sx={{ position: 'relative', height: rowHeight, mb: 0.5 }}
          >
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px' }}>
              {week.days.map((day) => (
                <Box
                  key={day.date}
                  data-date={day.date}
                  onClick={() => onCreateReservation && onCreateReservation(day.date)}
                  sx={{
                    // Today is framed with a thicker primary border (specs/planning/cumulative-month-calendar.md §6).
                    border: day.isToday ? '2px solid' : '1px solid',
                    borderColor: day.isToday ? 'primary.main' : 'divider',
                    borderRadius: 1,
                    position: 'relative',
                    overflow: 'hidden',
                    bgcolor: day.inMonth ? 'background.paper' : 'action.hover',
                    // A closure of every logement hatches the whole day.
                    ...(day.closedAll ? { backgroundImage: hatch } : {}),
                    cursor: onCreateReservation ? 'pointer' : 'default',
                    '&:hover': onCreateReservation ? { bgcolor: 'action.selected' } : undefined,
                  }}
                >
                  <Typography
                    variant="caption"
                    component="div"
                    sx={{
                      display: 'flex', alignItems: 'center', gap: 0.75, pl: 0.75, pr: 0.5, pt: 0.25, lineHeight: 1.4,
                      fontWeight: day.isToday ? 800 : 500,
                      color: day.isToday ? 'primary.main' : (day.inMonth ? 'text.primary' : 'text.disabled'),
                    }}
                  >
                    {dayHref ? (
                      <DayNumberLink date={day.date} href={dayHref(day.date)} onOpen={() => onOpenDay(day.date)}>{Number(day.date.slice(8, 10))}</DayNumberLink>
                    ) : Number(day.date.slice(8, 10))}
                    {publicHolidays && publicHolidays.has(day.date) && (
                      <Box component="span" sx={{ color: 'error.main', fontSize: 10, fontWeight: 600 }}>férié</Box>
                    )}
                    <Box component="span" sx={{ flex: 1 }} />
                    {markersFor && markersFor(day.date).map((mk) => (
                      <Box key={mk.key} component="span" title={mk.title} sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: mk.color }} />
                    ))}
                  </Typography>
                </Box>
              ))}
            </Box>
            {/* Rule 3 — the sessions of each day, under the stay lanes and a thin separator. Only the pills catch the pointer: the rest of the day keeps creating a reservation. */}
            {week.days.map((day, col) => day.sessions.length > 0 && (
              <Box
                key={`${day.date}-sessions`}
                sx={{
                  position: 'absolute', top: lanesBottom + 1, left: `calc(${(col / 7) * 100}% + 3px)`, width: `calc(${100 / 7}% - 5px)`,
                  borderTop: '1px solid', borderColor: 'divider', pt: '3px', display: 'flex', flexDirection: 'column', gap: `${PILL_STEP - PILL_H}px`,
                  pointerEvents: 'none',
                }}
              >
                {day.sessions.map((it) => {
                  const clickable = Boolean(it.path && onItemClick);
                  return (
                    <Tooltip key={it.key} title={sessionAria(it)} arrow>
                      <Box
                        data-session={it.key}
                        role={clickable ? 'button' : undefined}
                        tabIndex={clickable ? 0 : undefined}
                        aria-label={sessionAria(it)}
                        onClick={(e) => { e.stopPropagation(); openItem(it); }}
                        onKeyDown={sessionKeyDown(it)}
                        sx={{
                          pointerEvents: 'auto', height: PILL_H, display: 'flex', alignItems: 'center', gap: 0.5, px: 0.75, borderRadius: 0.75,
                          overflow: 'hidden', whiteSpace: 'nowrap', fontSize: 11, fontWeight: 600,
                          bgcolor: sessionTint(theme), color: 'info.dark', boxShadow: `inset 3px 0 0 ${theme.palette.info.main}`,
                          opacity: it.past ? 0.55 : 1, cursor: clickable ? 'pointer' : 'default',
                          transition: 'background-color 120ms ease-out',
                          '&:hover': clickable ? { bgcolor: alpha(theme.palette.info.main, 0.24) } : undefined,
                          '&:focus-visible': { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: 1 },
                          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
                        }}
                      >
                        {it.Icon && <it.Icon aria-hidden data-session-icon sx={{ fontSize: 13, flexShrink: 0 }} />}
                        <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>{it.startTime}</Box>
                        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label}</Box>
                      </Box>
                    </Tooltip>
                  );
                })}
              </Box>
            ))}
            {/* The label of a closure of every logement, once per week, under the stays. */}
            {week.globalClosures.map((c) => (
              <Tooltip key={`${c.item.key}-label`} title={`${c.item.label} (${closedRange(c.item)})`} arrow>
                <Typography
                  component="span"
                  tabIndex={0}
                  aria-label={closureBarLabel(c.item)}
                  {...closureProps(c.item, closureBarLabel(c.item))}
                  sx={{
                    ...(onClosureClick ? { cursor: 'pointer' } : {}),
                    '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1, borderRadius: 0.5 },
                    position: 'absolute',
                    left: `calc(${(c.startCol / 7) * 100}% + 6px)`,
                    maxWidth: `calc(${((c.endCol - c.startCol + 1) / 7) * 100}% - 10px)`,
                    bottom: 3, zIndex: 1,
                    fontSize: 11, fontWeight: 600, lineHeight: '14px', color: 'text.secondary',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}
                >
                  {closureLabel(c.item)}
                </Typography>
              </Tooltip>
            ))}
            {week.bars.map((bar) => {
              const { item } = bar;
              const closure = item.kind === 'closure';
              const left = `calc(${(bar.leftEdge / 7) * 100}% + 1px)`;
              const width = `calc(${((bar.rightEdge - bar.leftEdge) / 7) * 100}% - 2px)`;
              const top = HEADER_H + bar.lane * BAR_H;
              const radius = {
                borderTopLeftRadius: bar.roundStart ? 6 : 0, borderBottomLeftRadius: bar.roundStart ? 6 : 0,
                borderTopRightRadius: bar.roundEnd ? 6 : 0, borderBottomRightRadius: bar.roundEnd ? 6 : 0,
              };
              return (
                <Tooltip
                  key={`${item.key}-${bar.startCol}`}
                  title={closure ? `${closureBarLabel(item)}` : `${item.label} — ${item.platformDisplay || formatPlatformLabel(item.platform)}, ${frRange(item.startDate, item.endDate)}`}
                  arrow
                >
                  <Box
                    {...(closure
                      ? { 'data-closure-bar': item.key, tabIndex: 0, role: 'img', 'aria-label': closureBarLabel(item), ...closureProps(item, closureBarLabel(item)) }
                      : {
                        'data-bar': item.key, role: 'button', tabIndex: 0,
                        'aria-label': `${item.label} — ${item.platformDisplay || formatPlatformLabel(item.platform)}, ${frRange(item.startDate, item.endDate)}`,
                        onClick: (e) => { e.stopPropagation(); onReservationClick && onReservationClick(item.reservationId); },
                        onKeyDown: (e) => {
                          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onReservationClick && onReservationClick(item.reservationId); }
                        },
                      })}
                    sx={{
                      position: 'absolute', left, width, top, height: BAR_VISIBLE_H,
                      ...radius,
                      pl: 1, pr: 0.5, display: 'flex', alignItems: 'center', overflow: 'hidden',
                      fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', textOverflow: 'ellipsis',
                      ...(closure
                        ? {
                          bgcolor: 'background.paper', backgroundImage: hatch, color: 'text.primary', cursor: onClosureClick ? 'pointer' : 'default',
                          border: '1px solid', borderColor: alpha(theme.palette.text.primary, 0.25),
                          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 },
                        }
                        : { cursor: 'pointer', '&:focus-visible': { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: 1 }, transition: 'filter 120ms ease-out, background-color 120ms ease-out', ...stayBarSx(item) }),
                    }}
                  >
                    <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {closure ? `${closureLabel(item)} · ${item.label}` : item.label}
                    </Box>
                  </Box>
                </Tooltip>
              );
            })}
          </Box>
        );
      })}
    </Box>
  );
}

export default function CumulativeMonthCalendar({
  onReservationClick, onCreateReservation, onItemClick, onClosureClick, publicHolidays, markersFor, markerLegend = [], initialMonth, onVisibleMonthChange, openOnCurrentWeek = false, dayHref, onOpenDay, phoneHeight,
}) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const serverToday = useServerToday();
  const todayStr = serverToday || localIsoToday();

  // Rule 8 — no plugin, no contribution: the calendar is the stays alone. The cache is scoped by the contributing plugins so
  // that one switched on after the first read still fills the months already shown.
  const contributions = useSlot('calendar.items');
  const contributionsRef = useRef(contributions);
  contributionsRef.current = contributions;
  const scopeKey = `all|${contributions.map((c) => `${c.pluginId}:${c.key}`).join(',')}`;
  const loadMonth = useCallback(async (year, month, signal) => {
    const range = monthGridRange(year, month);
    const loaders = contributionsRef.current.map((c) => Promise.resolve()
      .then(() => c.load({ ...range, signal }))
      // The contribution's icon rides on each of its items: it opens their pill on the laptop (rule 3).
      .then((list) => ({ list: (Array.isArray(list) ? list : []).map((it) => ({ ...it, Icon: c.Icon })) }), () => ({ failed: true })));
    // A failed contribution never costs the stays (rule 9).
    const [calendar, ...extras] = await Promise.all([calendarApi.getCalendar({ ...range, signal }), ...loaders]);
    return {
      ...calendar,
      sessions: extras.flatMap((e) => e.list || []).sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)),
      sessionsFailed: extras.some((e) => e.failed),
    };
  }, []);
  const loadStamps = useCallback((months, signal) => loadMonthStamps(months, { signal }), []);
  const cache = useMonthDataCache(scopeKey, loadMonth, { loadStamps });
  useCheckOnReturn(cache.check, CALENDAR_CHECK_INTERVAL_MS);

  // The legend lists each platform ONCE, named as the server names it, in the colour the bars carry.
  const { platformsInView, hasClosures, sessionTitles } = useMemo(() => {
    const bySlug = new Map();
    const titles = new Set();
    let closures = false;
    Object.values(cache.entries).forEach((entry) => {
      if (!entry.data) return;
      if (entry.data.closures.length > 0) closures = true;
      (entry.data.sessions || []).forEach((it) => titles.add(it.title));
      entry.data.stays.forEach((s) => {
        const slug = normalizePlatformKey(s.platform);
        if (slug && !bySlug.has(slug)) bySlug.set(slug, { platform: slug, label: s.platformDisplay || formatPlatformLabel(s.platform), color: s.color });
      });
    });
    return {
      platformsInView: [...bySlug.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr')),
      hasClosures: closures,
      sessionTitles: [...titles].sort((a, b) => a.localeCompare(b, 'fr')),
    };
  }, [cache.entries]);

  // The legend is folded behind « Légende »: the colours are learnt once, the stays every day.
  const [legendOpen, setLegendOpen] = useState(false);

  const legendToggle = (platformsInView.length > 0 || hasClosures || sessionTitles.length > 0 || markerLegend.length > 0)
    ? <PlanningLegendToggle open={legendOpen} onToggle={() => setLegendOpen((v) => !v)} controls="cumulative-calendar-legend" />
    : null;

  return (
    <InfiniteMonthScroller
      cache={cache}
      initialMonth={initialMonth}
      onVisibleMonthChange={onVisibleMonthChange}
      todaySelector={openOnCurrentWeek ? CURRENT_WEEK_SELECTOR : undefined}
      today={todayStr}
      stickyHeader={isMobile ? null : WEEKDAY_HEADER}
      toolbarEnd={legendToggle}
      belowToolbar={(
        <Collapse in={legendOpen} unmountOnExit>
          <Stack id="cumulative-calendar-legend" direction="row" sx={{ flexWrap: 'wrap', gap: 1.5, mb: 1.5 }}>
            {platformsInView.map(({ platform, label, color }) => (
              <Stack key={platform} direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Box sx={{ width: 14, height: 12, borderRadius: 0.5, bgcolor: color }} />
                <Typography variant="caption" color="text.secondary">{label}</Typography>
              </Stack>
            ))}
            {sessionTitles.map((title) => (
              <Stack key={`session-${title}`} direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Box sx={{ width: 14, height: 12, borderRadius: 0.5, bgcolor: sessionTint(theme), boxShadow: `inset 3px 0 0 ${theme.palette.info.main}` }} />
                <Typography variant="caption" color="text.secondary">{title}</Typography>
              </Stack>
            ))}
            {markerLegend.map(({ key, color, label }) => (
              <Stack key={key} direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color }} />
                <Typography variant="caption" color="text.secondary">{label}</Typography>
              </Stack>
            ))}
            {hasClosures && (
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Box sx={{ width: 14, height: 12, borderRadius: 0.5, backgroundImage: closureHatch(theme), border: '1px solid', borderColor: 'divider' }} />
                <Typography variant="caption" color="text.secondary">Fermeture</Typography>
              </Stack>
            )}
          </Stack>
        </Collapse>
      )}
      minWidth={{ xs: 'auto', sm: CALENDAR_MIN_WIDTH }}
      phoneHeight={phoneHeight}
      renderMonth={({ year, month, data }) => (
        <MonthBlock
          year={year}
          month={month}
          data={data}
          todayStr={todayStr}
          isMobile={isMobile}
          onReservationClick={onReservationClick}
          onCreateReservation={onCreateReservation}
          onItemClick={onItemClick}
          onClosureClick={onClosureClick}
          publicHolidays={publicHolidays}
          markersFor={markersFor}
          dayHref={dayHref}
          onOpenDay={onOpenDay}
          onRetry={() => cache.retry(year, month)}
        />
      )}
    />
  );
}
