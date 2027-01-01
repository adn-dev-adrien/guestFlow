/**
 * DemoBanner — the permanent band of a public demo (specs/hosting/public-demo-mode.md rule 21). No prop: it reads
 * `GET /api/auth/options`, which carries `demo: true` on a demo only, and renders nothing otherwise. Cannot be dismissed.
 */
import React, { useEffect, useState } from 'react';
import { Alert } from '@mui/material';
import { settingsApi } from '../services/settingsApi';

export default function DemoBanner() {
  const [demo, setDemo] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => settingsApi.getAuthOptions())
      .then((o) => { if (alive) setDemo(Boolean(o && o.demo)); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!demo) return null;
  return <Alert severity="info" sx={{ mb: 2 }}>Démo : données fictives, remises à zéro chaque nuit.</Alert>;
}
