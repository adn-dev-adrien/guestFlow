/**
 * LoadingState — the one way to render a loading placeholder (specs/design-system/ds-components.md §3.1).
 *
 * Props:
 *   variant?: 'spinner' | 'skeleton'   default 'spinner'
 *   rows?:    number                    skeleton row count (default 3)
 *   label?:   string                    optional French caption under the spinner
 *   py?:      number                    vertical padding (spacing units, default 6)
 *
 * While a placeholder is mounted, the page keeps the height it had under the reader: a section that
 * swaps its content for a spinner (a switch, a filter) no longer shortens the page, so the browser
 * does not pull the scroll up and the reader stays where they were (specs/design-system/design-system.md §3.3).
 */
import React, { useLayoutEffect } from 'react';
import { Box, CircularProgress, Skeleton, Stack, Typography } from '@mui/material';

// Scroll as of the last frame: by the time a placeholder mounts, the shorter page has already clamped it.
let last = { y: 0, path: '' };
if (typeof window !== 'undefined') {
  const note = () => { last = { y: window.scrollY, path: window.location.pathname }; };
  note();
  window.addEventListener('scroll', note, { passive: true });
}

function useHoldPageHeight() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    // Only a scroll the browser clamped (pinned to the bottom of a shorter page, same page) is given back;
    // a scroll the app made itself (route change, jump to today) is left alone.
    const clamped = window.scrollY < last.y && window.location.pathname === last.path
      && window.scrollY + window.innerHeight >= root.scrollHeight - 1;
    if (clamped) {
      root.style.minHeight = `${Math.max(parseFloat(root.style.minHeight) || 0, last.y + window.innerHeight)}px`;
      window.scrollTo(0, last.y);
    }
    // Released once no placeholder is left, read from the page rather than counted, so it cannot leak.
    return () => requestAnimationFrame(() => {
      if (!document.querySelector('[data-holds-page]')) root.style.minHeight = '';
    });
  }, []);
}

export default function LoadingState({ variant = 'spinner', rows = 3, label, py = 6 }) {
  useHoldPageHeight();
  if (variant === 'skeleton') {
    return (
      <Stack spacing={1} sx={{ py: 2 }} aria-busy="true" data-holds-page>
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} variant="rounded" height={40} />
        ))}
      </Stack>
    );
  }
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5, py }} aria-busy="true" data-holds-page>
      <CircularProgress />
      {label && <Typography variant="body2" color="text.secondary">{label}</Typography>}
    </Box>
  );
}
