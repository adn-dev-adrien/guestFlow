/**
 * ReservationSearchBox — generic "jump to a reservation" search
 * (specs/reservations/reservation-number-and-search.md §6).
 *
 * An async, debounced MUI Autocomplete that queries `GET /reservations/search?q=` as the operator
 * types (matching by number / name / first name / "last first" — all server-side) and calls
 * `onSelect(reservationId)` when a result is picked. Purely presentational: the server does the
 * matching, shaping and capping; this component renders the dropdown and reports the selection.
 * Reusable anywhere a reservation lookup is needed (mounted on Calendrier + Dashboard).
 *
 * Props:
 *   onSelect:    (reservationId: number) => void   — required; fired when a result is chosen
 *   placeholder: string                            — optional input placeholder
 *   sx:          object                            — optional wrapper sx (e.g. maxWidth)
 *   autoFocus:   boolean                           — optional
 */

import React, { useEffect, useRef, useState } from 'react';
import { Autocomplete, TextField, InputAdornment, Box, Typography, Chip } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { reservationsApi } from '../services/reservationsApi';

const DEBOUNCE_MS = 250;

function formatStayRange(startIso, endIso) {
  const fmt = (iso, opts) => {
    if (!iso) return '';
    try { return new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString('fr-FR', opts); }
    catch { return ''; }
  };
  if (!startIso || !endIso) return fmt(startIso || endIso, { day: '2-digit', month: 'short', year: 'numeric' });
  const sameMonth = String(startIso).slice(0, 7) === String(endIso).slice(0, 7);
  const start = sameMonth ? fmt(startIso, { day: '2-digit' }) : fmt(startIso, { day: '2-digit', month: 'short', year: 'numeric' });
  const end = fmt(endIso, { day: '2-digit', month: 'short', year: 'numeric' });
  return `${start} → ${end}`;
}

export default function ReservationSearchBox({ onSelect, placeholder = 'Rechercher une réservation (n°, nom, prénom, email)…', sx, autoFocus = false }) {
  const [inputValue, setInputValue] = useState('');
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const debounceRef = useRef(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    const term = inputValue.trim();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!term) { setOptions([]); setFailed(false); setLoading(false); return undefined; }
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      const reqId = (reqIdRef.current += 1);
      try {
        const rows = await reservationsApi.searchReservations(term);
        // Ignore stale responses (a newer keystroke already fired).
        if (reqId === reqIdRef.current) { setOptions(Array.isArray(rows) ? rows : []); setFailed(false); }
      } catch {
        if (reqId === reqIdRef.current) { setOptions([]); setFailed(true); }
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [inputValue]);

  return (
    <Autocomplete
      size="small"
      openText="Ouvrir"
      closeText="Fermer"
      clearText="Effacer"
      sx={sx}
      options={options}
      loading={loading}
      // Server already filtered — never re-filter client-side.
      filterOptions={(x) => x}
      inputValue={inputValue}
      onInputChange={(_e, v, reason) => { if (reason !== 'reset') setInputValue(v); }}
      // The box is an action launcher, not a value holder: clear after a pick.
      value={null}
      onChange={(_e, option) => {
        if (option && option.id != null && typeof onSelect === 'function') {
          onSelect(option.id);
          setInputValue('');
          setOptions([]);
        }
      }}
      getOptionLabel={(o) => (o && (o.reservationNumber || o.clientFullName)) || ''}
      isOptionEqualToValue={(o, v) => o.id === v.id}
      noOptionsText={failed ? 'Recherche indisponible.' : (inputValue.trim() ? 'Aucune réservation' : 'Numéro ou nom à saisir…')}
      loadingText="Recherche…"
      renderOption={(props, option) => {
        // React 19 + MUI v9: `key` is part of `props`; extract it so it isn't spread (spreading a
        // `key` is a React warning → would trip the E2E "zero console errors" guard).
        const { key, ...liProps } = props;
        return (
          <Box component="li" key={key} {...liProps} sx={{ display: 'block !important', py: 1 }}>
            <Typography variant="body2" component="div" sx={{ fontWeight: 600 }}>
              {option.reservationNumber ? `${option.reservationNumber} · ` : ''}{option.clientFullName || '—'}
              {option.cancelled && <Chip size="small" color="error" variant="outlined" label="Annulée" sx={{ ml: 1, height: 20 }} />}
              {option.superseded && <Chip size="small" color="warning" variant="outlined" label="Doublon écarté" sx={{ ml: 1, height: 20 }} />}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {[option.propertyName, formatStayRange(option.startDate, option.endDate)].filter(Boolean).join(' · ')}
            </Typography>
          </Box>
        );
      }}
      renderInput={(params) => (
        // MUI v9 exposes the input slot via `params.slotProps.input` (no more `params.InputProps`).
        // Merge our search-icon start adornment in; the Autocomplete keeps its own end adornment
        // (clear/popup icons + the `loading` spinner) through the spread.
        <TextField
          {...params}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label="Rechercher une réservation"
          slotProps={{
            ...params.slotProps,
            input: {
              ...(params.slotProps && params.slotProps.input),
              startAdornment: (
                <InputAdornment position="start"><SearchIcon fontSize="small" color="action" /></InputAdornment>
              ),
            },
          }}
        />
      )}
    />
  );
}
