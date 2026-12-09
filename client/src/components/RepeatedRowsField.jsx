/**
 * RepeatedRowsField — an ordered list of small records edited as rows, for a settings form: add, remove, move up / down, and the server's refusal under the field of the row
 * it names. It edits the list only; the limits and the validation belong to the server (fat backend), this component shows its messages where they belong.
 *
 * Props:
 *   - rows: Array<object>                  — the records, in the operator's order.
 *   - onChange: (rows) => void
 *   - fields: Array<{ key, label, cols?, inputMode?, type?, autoComplete? }>
 *       one text field per entry; `cols` (1-6, default 6) is its width on a line of six from `sm` up, every field is full width on `xs`.
 *   - path: string                         — the prefix of the server's keys: a refusal is read at `<path>.<index>.<field key>`, the list's own at `<path>`.
 *   - errors?: { [key]: string }
 *   - newRow: () => object                 — the record « add » appends.
 *   - max?: number                         — « add » is disabled at the limit.
 *   - addLabel: string                     — the text button under the rows (« Ajouter un contact »).
 *   - removeLabel: string                  — the tooltip and aria-label of a row's remove button (« Retirer ce contact »).
 *   - rowLabel: (row, index) => string     — names a row for assistive technology (« Contact 2 : Sophie »).
 *   - emptyMessage: string                 — shown while there is no row.
 *   - disabled?: boolean
 *
 * Touch targets are 44 px; on `xs` a row's three actions sit in a line at its foot.
 */
import React, { useEffect, useRef } from 'react';
import { Box, Button, IconButton, TextField, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import CloseIcon from '@mui/icons-material/Close';

const iconButtonSx = { minWidth: 44, minHeight: 44 };

export default function RepeatedRowsField({
  rows = [], onChange, fields, path, errors = {}, newRow, max = Infinity, addLabel, removeLabel, rowLabel, emptyMessage, disabled = false,
}) {
  const patch = (index, key, value) => onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  const move = (index, delta) => {
    const next = [...rows];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };

  const removeButtons = useRef([]);
  const addButton = useRef(null);
  const focusAfterRemove = useRef(null);
  const remove = (index) => {
    focusAfterRemove.current = index;
    onChange(rows.filter((_, i) => i !== index));
  };
  // Focus goes to the next row's remove button (the previous one when the last row left), or to the add button.
  useEffect(() => {
    if (focusAfterRemove.current === null) return;
    const target = removeButtons.current[Math.min(focusAfterRemove.current, rows.length - 1)] || addButton.current;
    focusAfterRemove.current = null;
    if (target) target.focus();
  }, [rows]);

  const listError = errors[path];

  return (
    <Box>
      {listError && <Typography variant="caption" color="error" role="alert" sx={{ display: 'block', mb: 1 }}>{listError}</Typography>}
      {rows.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{emptyMessage}</Typography>
      )}
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {rows.map((row, index) => (
          <Box
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            component="li"
            role="group"
            aria-label={rowLabel(row, index)}
            sx={{
              border: 1, borderColor: 'divider', borderRadius: 1, p: { xs: 1.5, sm: 2 }, display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(6, minmax(0, 1fr))' },
            }}
          >
            {fields.map((field) => {
              const error = errors[`${path}.${index}.${field.key}`];
              return (
                <TextField
                  key={field.key}
                  label={field.label}
                  value={row[field.key] || ''}
                  onChange={(e) => patch(index, field.key, e.target.value)}
                  error={Boolean(error)}
                  helperText={error || undefined}
                  disabled={disabled}
                  type={field.type || 'text'}
                  autoComplete={field.autoComplete || 'off'}
                  slotProps={{ htmlInput: { inputMode: field.inputMode, autoCapitalize: 'none', spellCheck: false } }}
                  sx={{ gridColumn: { xs: 'auto', sm: `span ${field.cols || 6}` } }}
                />
              );
            })}
            <Box sx={{ gridColumn: { xs: 'auto', sm: '1 / -1' }, display: 'flex', justifyContent: { xs: 'space-between', sm: 'flex-end' }, gap: 0.5 }}>
              <Tooltip title="Monter">
                <span><IconButton aria-label={`Monter · ${rowLabel(row, index)}`} onClick={() => move(index, -1)} disabled={disabled || index === 0} sx={iconButtonSx}><ArrowUpwardIcon fontSize="small" /></IconButton></span>
              </Tooltip>
              <Tooltip title="Descendre">
                <span><IconButton aria-label={`Descendre · ${rowLabel(row, index)}`} onClick={() => move(index, 1)} disabled={disabled || index === rows.length - 1} sx={iconButtonSx}><ArrowDownwardIcon fontSize="small" /></IconButton></span>
              </Tooltip>
              <Tooltip title={removeLabel}>
                <span>
                  <IconButton ref={(el) => { removeButtons.current[index] = el; }} aria-label={`${removeLabel} · ${rowLabel(row, index)}`} onClick={() => remove(index)} disabled={disabled} sx={iconButtonSx}><CloseIcon fontSize="small" /></IconButton>
                </span>
              </Tooltip>
            </Box>
          </Box>
        ))}
      </Box>
      <Button
        startIcon={<AddIcon />}
        ref={addButton}
        onClick={() => onChange([...rows, newRow()])}
        disabled={disabled || rows.length >= max}
        sx={{ mt: rows.length ? 1.5 : 0 }}
      >
        {addLabel}
      </Button>
    </Box>
  );
}
