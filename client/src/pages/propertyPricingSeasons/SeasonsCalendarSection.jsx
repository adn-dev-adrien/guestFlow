/**
 * SeasonsCalendarSection — the seasons calendar of a property (months grid, phone month stepper, legend and day
 * selection). Presentational: every value and handler comes from PropertyPricingSeasonsPage.
 *
 * Props: the calendar state (months, selection, markers, seasons) and its handlers, as named in the destructuring below.
 */

import { Grid, Card, CardContent, Box, IconButton, Typography } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { alpha } from '@mui/material/styles';
import { displayDate } from '../../utils/formatters';
import { getMondayStart, toIsoDate, findClosureForDate, monthLabel, getSortedDateRanges } from './seasonsPageParts';

export default function SeasonsCalendarSection({
  yearsToDisplay, setDisplayStartYear, displayStartYear, minYear, maxYear, isPhone,
  stepPhoneMonth, phoneMonth, getSeasonForDate, publicHolidays, markersFor, property,
  handleDayMouseDown, handleDayMouseEnter, handleDayClick, isInSelection, markerCaptions,
}) {
  return (
    <Grid container spacing={3} sx={{ mb: 3 }}>
      {yearsToDisplay.map((year) => (
        <Grid key={year} size={12}>
          <Card>
            <CardContent>
              {/* One year at a time, navigated by the arrows framing it. */}
              <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: { xs: 1, sm: 2 }, mb: 2.5 }}>
                <IconButton
                  onClick={() => setDisplayStartYear((y) => y - 1)}
                  disabled={displayStartYear <= minYear - 1}
                  aria-label="Année précédente"
                  size="large"
                >
                  <ChevronLeftIcon fontSize="inherit" />
                </IconButton>
                <Typography
                  component="div"
                  sx={{ fontSize: { xs: 30, sm: 40 }, fontWeight: 700, lineHeight: 1, minWidth: { xs: 100, sm: 130 }, textAlign: 'center', letterSpacing: 1 }}
                >
                  {year}
                </Typography>
                <IconButton
                  onClick={() => setDisplayStartYear((y) => y + 1)}
                  disabled={displayStartYear >= maxYear + 2}
                  aria-label="Année suivante"
                  size="large"
                >
                  <ChevronRightIcon fontSize="inherit" />
                </IconButton>
              </Box>
              {isPhone && (
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                  <IconButton
                    onClick={() => stepPhoneMonth(-1)}
                    disabled={phoneMonth === 0 && displayStartYear <= minYear - 1}
                    aria-label="Mois précédent"
                    sx={{ width: 44, height: 44 }}
                  >
                    <ChevronLeftIcon />
                  </IconButton>
                  <Typography variant="body2" sx={{ fontWeight: 700, textTransform: 'capitalize' }}>
                    {new Date(year, phoneMonth, 1).toLocaleDateString('fr-FR', { month: 'long' })}
                  </Typography>
                  <IconButton
                    onClick={() => stepPhoneMonth(1)}
                    disabled={phoneMonth === 11 && displayStartYear >= maxYear + 2}
                    aria-label="Mois suivant"
                    sx={{ width: 44, height: 44 }}
                  >
                    <ChevronRightIcon />
                  </IconButton>
                </Box>
              )}
              <Grid container spacing={1.5}>
                {Array.from({ length: 12 }, (_, month) => month)
                  .filter((month) => !isPhone || month === phoneMonth)
                  .map((month) => {
                  const first = new Date(year, month, 1);
                  const last = new Date(year, month + 1, 0);
                  const startGrid = getMondayStart(first);
                  const cells = [];
                  for (let i = 0; i < 42; i++) {
                    const d = new Date(startGrid);
                    d.setDate(startGrid.getDate() + i);
                    const dateStr = toIsoDate(d);
                    const inMonth = d.getMonth() === month;
                    const season = getSeasonForDate(dateStr);
                    const isPublicHoliday = publicHolidays.has(dateStr);
                    const hasMarker = markersFor(dateStr).length > 0;
                    const coveringRange = season ? (season.dateRanges || []).find((r) => dateStr >= r.startDate && dateStr <= r.endDate) : null;
                    const seasonDefaultMin = season ? Number(season.minNights || 1) : 1;
                    const dayMin = coveringRange ? Number(coveringRange.minNights ?? seasonDefaultMin) : seasonDefaultMin;
                    // Changeover markers (specs/pricing/tariff-recipes.md §3.4 rule 25): range override
                    // ⇒ season default ⇒ unrestricted; the marker shows only on the permitted weekday.
                    const arrivalDay = coveringRange?.changeoverArrival ?? season?.changeoverArrival ?? null;
                    const departureDay = coveringRange?.changeoverDeparture ?? season?.changeoverDeparture ?? null;
                    const weekday = d.getDay();
                    const isArrivalDay = arrivalDay != null && arrivalDay !== '' && Number(arrivalDay) === weekday;
                    const isDepartureDay = departureDay != null && departureDay !== '' && Number(departureDay) === weekday;
                    const closure = findClosureForDate(property.closureRanges, dateStr);
                    const eventLabel = coveringRange?.eventLabel || null;
                    cells.push({ dateStr, day: d.getDate(), inMonth, season, isPublicHoliday, hasMarker, dayMin, seasonDefaultMin, isArrivalDay, isDepartureDay, closure, eventLabel });
                  }

                  return (
                    <Grid
                      key={`${year}-${month}`}
                      size={{
                        xs: 12,
                        sm: 6,
                        md: 4,
                        lg: 3
                      }}>
                      <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1 }}>
                        <Typography variant="caption" sx={{ fontWeight: 700, mb: 0.5, display: 'block' }}>{monthLabel(year, month)}</Typography>
                        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.3 }}>
                          {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((wd, idx) => (
                            <Typography key={`${wd}-${idx}`} variant="caption" sx={{ textAlign: 'center', color: 'text.secondary', fontWeight: 700 }}>{wd}</Typography>
                          ))}
                          {cells.map((c, idx) => (
                            <Box
                              key={`${c.dateStr}-${idx}`}
                              onMouseDown={(e) => { if (c.inMonth) handleDayMouseDown(e, c.dateStr); }}
                              onMouseEnter={() => { if (c.inMonth) handleDayMouseEnter(c.dateStr); }}
                              onClick={() => handleDayClick(c)}
                              sx={{
                                height: 20,
                                borderRadius: 0.8,
                                userSelect: 'none',
                                // A closed day is greyed out and loses its season colour: it is not
                                // sellable, so showing a tariff there is noise (spec rule 25bis).
                                borderTop: (t) => (c.inMonth && c.season && !c.closure ? `3px solid ${c.season.color || t.palette.primary.main}` : '3px solid transparent'),
                                bgcolor: (t) => {
                                  if (!c.inMonth) return 'transparent';
                                  if (isInSelection(c.dateStr)) return alpha(t.palette.primary.main, 0.28);
                                  if (c.closure) return t.palette.action.disabledBackground;
                                  // 0x8C ≈ 55 % d'opacité. À 0x22 (13 %) les six saisons du Gîte
                                  // s'affichaient #E3F3E3, #E9F3E3, #EEF1E2… : six blancs à peine
                                  // teintés, séparés par un écart perceptuel de 2 à 4 ΔE, sous le
                                  // seuil où l'œil distingue. Aucune palette ne pouvait le corriger.
                                  // À 55 % l'écart passe à 19 ΔE et l'encre garde 5,6:1 de
                                  // contraste au pire, très au-dessus des 4,5:1 exigés.
                                  return c.season ? `${c.season.color || t.palette.primary.main}8C` : t.palette.background.paper;
                                },
                                color: c.inMonth ? (c.closure ? 'text.disabled' : 'text.primary') : 'transparent',
                                fontSize: 10,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                position: 'relative',
                                cursor: c.inMonth ? 'pointer' : 'default',
                                // An event night keeps its season colour on top and adds a dotted
                                // frame — a third channel that reads as « something else decided
                                // this week » (specs/tariff-events-and-extra-guest-tiers §6).
                                border: (t) => (c.inMonth && c.eventLabel && !c.closure
                                  ? `1px dotted ${t.palette.secondary.main}` : '1px solid transparent'),
                                outline: (t) => (isInSelection(c.dateStr) ? `2px solid ${t.palette.primary.main}` : 'none'),
                                outlineOffset: '-2px',
                                '&:hover': c.inMonth && !isInSelection(c.dateStr) ? {
                                  outline: (t) => `1px solid ${c.season ? (c.season.color || t.palette.primary.main) : t.palette.divider}`,
                                } : undefined,
                              }}
                              title={c.closure
                                ? `Fermé — ${c.closure.label || 'fermeture'} (${displayDate(c.closure.startDate)} → ${displayDate(c.closure.endDate)})`
                                : [
                                  c.season ? `${c.season.label} (${getSortedDateRanges(c.season.dateRangesVisible || c.season.dateRanges).map((range) => `${displayDate(range.startDate)} → ${displayDate(range.endDate)}`).join(' | ')})` : '',
                                  c.inMonth && c.dayMin > 1 ? `min ${c.dayMin} nuits` : '',
                                  c.eventLabel || '',
                                ].filter(Boolean).join(' · ')}
                            >
                              {c.inMonth ? c.day : ''}
                              {/* Effective minimum shown whenever it exceeds 1 — a season-wide
                                  minimum is a constraint too, not only a range override
                                  (specs/pricing/tariff-recipes.md §3.4 rule 25). */}
                              {!c.closure && c.inMonth && c.dayMin > 1 && (
                                <Box sx={{ position: 'absolute', top: -1, right: 1, fontSize: 8, fontWeight: 700, color: 'warning.dark', lineHeight: 1 }}>
                                  {c.dayMin}
                                </Box>
                              )}
                              {!c.closure && c.inMonth && c.isArrivalDay && (
                                <Box sx={{ position: 'absolute', left: 0, top: '50%', transform: 'translateY(-50%)', width: 0, height: 0, borderTop: '3px solid transparent', borderBottom: '3px solid transparent', borderLeft: '4px solid', borderLeftColor: 'success.main' }} />
                              )}
                              {!c.closure && c.inMonth && c.isDepartureDay && (
                                <Box sx={{ position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)', width: 0, height: 0, borderTop: '3px solid transparent', borderBottom: '3px solid transparent', borderRight: '4px solid', borderRightColor: 'secondary.main' }} />
                              )}
                              {c.inMonth && c.isPublicHoliday && (
                                <Box sx={{ width: 4, height: 4, borderRadius: '50%', bgcolor: 'error.main', position: 'absolute', bottom: 1, left: 1 }} />
                              )}
                              {c.inMonth && c.hasMarker && (
                                <Box sx={{ width: 4, height: 4, borderRadius: '50%', bgcolor: 'info.main', position: 'absolute', bottom: 1, right: 1 }} />
                              )}
                            </Box>
                          ))}
                        </Box>
                      </Box>
                    </Grid>
                  );
                })}
              </Grid>
              {/* Legend (specs/pricing/tariff-recipes.md §3.4 rule 25) — the calendar now carries five
                  distinct signals; every marker is named here. */}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: { xs: 1.5, sm: 2.5 }, mt: 1.5, alignItems: 'center' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Box sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: 'action.disabledBackground', border: '1px solid', borderColor: 'divider' }} />
                  <Typography variant="caption" color="text.secondary">fermeture</Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'error.main' }} />
                  <Typography variant="caption" color="text.secondary">jour férié</Typography>
                </Box>
                {markerCaptions.map((caption) => (
                  <Box key={caption} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'info.main' }} />
                    <Typography variant="caption" color="text.secondary">{caption}</Typography>
                  </Box>
                ))}
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, color: 'warning.dark' }}>3</Typography>
                  <Typography variant="caption" color="text.secondary">minimum de nuits</Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Box sx={{ width: 0, height: 0, borderTop: '4px solid transparent', borderBottom: '4px solid transparent', borderLeft: '5px solid', borderLeftColor: 'success.main' }} />
                  <Typography variant="caption" color="text.secondary">arrivée possible</Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Box sx={{ width: 0, height: 0, borderTop: '4px solid transparent', borderBottom: '4px solid transparent', borderRight: '5px solid', borderRightColor: 'secondary.main' }} />
                  <Typography variant="caption" color="text.secondary">départ possible</Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Box sx={{ width: 10, height: 10, borderRadius: 0.5, border: '1px dotted', borderColor: 'secondary.main' }} />
                  <Typography variant="caption" color="text.secondary">événement</Typography>
                </Box>
              </Box>
            </CardContent>
          </Card>
        </Grid>
      ))}
    </Grid>
  );
}
