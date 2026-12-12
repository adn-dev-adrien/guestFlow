/**
 * ReorderableList — a short list the operator orders with « Monter » / « Descendre » buttons, one compact row each. It reorders the
 * list only; saving it and validating it belong to the page and the server (fat backend).
 *
 * Props:
 *   - rows: Array<object>                       — the records, in the operator's order.
 *   - onChange: (rows) => void                  — called with the new order after a move.
 *   - getKey: (row) => string | number          — a stable key per row (its id).
 *   - renderRow: (row) => ReactNode             — the row's content (name, muted detail…), left of the buttons.
 *   - upLabel: (row) => string                  — aria-label and tooltip of the up button (« Monter · Le Fournil »).
 *   - downLabel: (row) => string                — aria-label and tooltip of the down button.
 *   - label: string                             — accessible name of the list.
 *   - disabled?: boolean                        — every button disabled (a save in flight).
 *
 * The first row cannot go up, the last cannot go down. After a move the focus stays on the button just pressed (or, when the row
 * reaches an end and that button is disabled, on the opposite one) so the operator can press it again. A moved row slides over 150 ms,
 * none under `prefers-reduced-motion`. Buttons are 44 × 44 px; the list is full width on `xs`.
 */
import React, { useLayoutEffect, useRef } from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';

const iconButtonSx = { minWidth: 44, minHeight: 44 };
const SLIDE_MS = 150;
const SLIDE_EASING = 'cubic-bezier(0.2, 0, 0, 1)';

export default function ReorderableList({
  rows = [], onChange, getKey, renderRow, upLabel, downLabel, label, disabled = false,
}) {
  const buttons = useRef(new Map());
  const rowNodes = useRef(new Map());
  const tops = useRef(new Map());
  const pendingFocus = useRef(null);

  const move = (index, delta) => {
    const row = rows[index];
    rowNodes.current.forEach((node, key) => tops.current.set(key, node.getBoundingClientRect().top));
    const target = index + delta;
    const wantsEnd = (delta < 0 && target === 0) || (delta > 0 && target === rows.length - 1);
    pendingFocus.current = { key: getKey(row), direction: delta < 0 ? 'up' : 'down', wantsEnd };
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  useLayoutEffect(() => {
    const reduced = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced) {
      rowNodes.current.forEach((node, key) => {
        const before = tops.current.get(key);
        if (before === undefined || typeof node.animate !== 'function') return;
        const delta = before - node.getBoundingClientRect().top;
        if (delta) node.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], { duration: SLIDE_MS, easing: SLIDE_EASING });
      });
    }
    tops.current.clear();
    const focus = pendingFocus.current;
    pendingFocus.current = null;
    if (!focus) return;
    const direction = focus.wantsEnd ? (focus.direction === 'up' ? 'down' : 'up') : focus.direction;
    const button = buttons.current.get(`${focus.key}:${direction}`);
    if (button) button.focus();
  }, [rows]);

  const setButton = (key, direction) => (node) => {
    if (node) buttons.current.set(`${key}:${direction}`, node);
    else buttons.current.delete(`${key}:${direction}`);
  };

  return (
    <Box component="ul" aria-label={label} sx={{ listStyle: 'none', m: 0, p: 0, width: '100%' }}>
      {rows.map((row, index) => {
        const key = getKey(row);
        return (
          <Box
            key={key}
            component="li"
            ref={(node) => { if (node) rowNodes.current.set(key, node); else rowNodes.current.delete(key); }}
            sx={{
              display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, px: { xs: 1.5, sm: 2 }, py: 0.5,
              borderTop: index === 0 ? 0 : 1, borderColor: 'divider',
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>{renderRow(row)}</Box>
            <Tooltip title={upLabel(row)}>
              <span>
                <IconButton ref={setButton(key, 'up')} aria-label={upLabel(row)} disabled={disabled || index === 0} onClick={() => move(index, -1)} sx={iconButtonSx}>
                  <ArrowUpwardIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={downLabel(row)}>
              <span>
                <IconButton ref={setButton(key, 'down')} aria-label={downLabel(row)} disabled={disabled || index === rows.length - 1} onClick={() => move(index, 1)} sx={iconButtonSx}>
                  <ArrowDownwardIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </Box>
        );
      })}
    </Box>
  );
}
