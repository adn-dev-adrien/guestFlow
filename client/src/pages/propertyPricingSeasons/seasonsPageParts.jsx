/**
 * Pure helpers and read-only cards of the property pricing seasons page: date/decimal parsing and
 * formatting, tier and date-range normalisation, the season identity and ranges cells.
 */

import React from 'react';
import dayjs from 'dayjs';
import { Box, Typography, Chip } from '@mui/material';
import { displayDate } from '../../utils/formatters';

const DEFAULT_COLORS = ['#1976d2', '#2e7d32', '#f57c00', '#6a1b9a', '#00838f', '#d81b60', '#5d4037'];

function toIsoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Absolute month number (year * 12 + month) of a date: the calendar window moves on it. */
function monthIndexOf(date) {
  return date.getFullYear() * 12 + date.getMonth();
}

function monthLabel(year, month) {
  return new Date(year, month, 1).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
}

function getMondayStart(date) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  return d;
}

function parseTiers(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseDateRanges(value, startDate, endDate) {
  if (Array.isArray(value) && value.length > 0) return value;
  if (value) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // ignore invalid JSON and fallback to legacy fields
    }
  }
  if (startDate && endDate) return [{ startDate, endDate }];
  return [{ startDate: '', endDate: '' }];
}

function getSortedDateRanges(ranges) {
  return (ranges || [])
    .filter((range) => range.startDate && range.endDate)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
}

// Only the ranges that still have sellable days ahead — a season's past dates are noise on a page
// whose job is to answer « what do I charge from here on ». Purely presentational: nothing is
// dropped from the data (specs/pricing/tariff-recipes.md §3.4 rule 25quinquies).
function upcomingRangesFrom(ranges, todayIso) {
  return getSortedDateRanges(ranges).filter((range) => range.endDate >= todayIso);
}

// Closure lookup for a day — the ranges come computed from the server, this is a plain containment
// test (specs/pricing/tariff-recipes.md §3.4 rule 25bis).
function findClosureForDate(closureRanges, dateStr) {
  return (closureRanges || []).find((c) => dateStr >= c.startDate && dateStr <= c.endDate) || null;
}

// Changeover weekdays (specs/pricing/tariff-recipes.md §3.4) — JS convention 0 = dimanche … 6 = samedi,
// listed Monday-first for the French eye. '' = « Aucun » = unrestricted.
const WEEKDAYS_FR = [
  { value: 1, label: 'lundi' }, { value: 2, label: 'mardi' }, { value: 3, label: 'mercredi' },
  { value: 4, label: 'jeudi' }, { value: 5, label: 'vendredi' }, { value: 6, label: 'samedi' },
  { value: 0, label: 'dimanche' },
];

// The season's identity — colour dot, label, and whether a recipe owns it. Shared by the desktop
// table and the mobile card list so the two can never drift apart.
function SeasonIdentity({ season, recipesOn }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: (t) => season.color || t.palette.primary.main }} />
      {season.label}
      {/* Recipe-owned vs manual (specs/pricing/tariff-recipes.md §3.2 rule 9). */}
      <Chip
        size="small"
        variant="outlined"
        color={recipesOn && season.seasonKey ? 'info' : 'default'}
        label={recipesOn && season.seasonKey ? 'Recette' : 'Manuelle'}
        sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: '0.7rem' } }}
      />
    </Box>
  );
}

/**
 * A season's sellable date ranges, grouped under a discreet year rule.
 *
 * Closed dates are hidden from the display only — the stored ranges keep their full span, so moving
 * a closure re-reveals them (specs/pricing/tariff-recipes.md §3.4 rule 25ter). Past ranges are hidden
 * too: only what is still sellable is worth reading here.
 *
 * A date NEVER wraps: `21/06/2027 → 27/06/2027` broken across two lines is unreadable, and the
 * event chip used to force exactly that. The chips wrap below the date instead.
 */
function SeasonRanges({ season, ranges }) {
  if (ranges.length === 0) {
    return (
      <Typography variant="caption" color="text.secondary">
        {getSortedDateRanges(season.dateRanges).length === 0
          ? 'aucune plage'
          : (getSortedDateRanges(season.dateRangesVisible || season.dateRanges).length === 0
            ? 'entièrement en fermeture'
            : 'aucune date à venir')}
      </Typography>
    );
  }
  return ranges.map((range, index, all) => (
    <React.Fragment key={`${season.id}-range-${index}`}>
      {(index === 0 || range.startDate.slice(0, 4) !== all[index - 1].startDate.slice(0, 4)) && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: index === 0 ? 0 : 0.75, mb: 0.25 }}>
          <Typography variant="caption" sx={{ color: 'text.disabled', fontWeight: 600, letterSpacing: 0.5 }}>
            {range.startDate.slice(0, 4)}
          </Typography>
          <Box sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
        </Box>
      )}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ lineHeight: 1.25, whiteSpace: 'nowrap' }}>
          {displayDate(range.startDate)} → {displayDate(range.endDate)}
        </Typography>
        {range.minNights != null && (
          <Chip size="small" label={`min ${range.minNights}`} color="warning" variant="outlined" sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: '0.7rem' } }} />
        )}
        {/* WHY this week is priced the way it is, readable from the table alone
            (specs/tariff-events-and-extra-guest-tiers §3.3 rule 15bis). No icon: it bought nothing
            and cost the ~20 px that pushed the date onto a second line. */}
        {range.eventLabel && (
          <Chip
            size="small"
            label={range.eventLabel}
            color="secondary"
            variant="outlined"
            sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: '0.7rem' } }}
          />
        )}
      </Box>
    </React.Fragment>
  ));
}

function isoToDayjs(value) {
  return value ? dayjs(value) : null;
}

function dayjsToIso(value) {
  return value && value.isValid() ? value.format('YYYY-MM-DD') : '';
}

function parseDecimalInput(value) {
  if (value === null || value === undefined) return null;
  const normalized = String(value).replace(',', '.').trim();
  if (!normalized || normalized === '.' || normalized === '-.' || normalized === '-') return null;
  if (normalized.endsWith('.')) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatDecimalForInput(value) {
  return Number(value || 0).toFixed(2).replace('.', ',');
}

function sanitizeDecimalInput(raw) {
  // Accept , or . as decimal separator; strip everything else except digits and minus
  return String(raw || '').replace(/\./g, ',').replace(/[^0-9,\-]/g, '');
}

export { DEFAULT_COLORS, toIsoDate, monthIndexOf, monthLabel, getMondayStart, parseTiers, parseDateRanges, getSortedDateRanges, upcomingRangesFrom, findClosureForDate, WEEKDAYS_FR, SeasonIdentity, SeasonRanges, isoToDayjs, dayjsToIso, parseDecimalInput, formatDecimalForInput, sanitizeDecimalInput };
