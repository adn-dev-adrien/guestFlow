/**
 * ClientHistorySection — the « Historique des modifications » of a client record, folded, fetched when opened
 * (specs/resources/outside-booking-client-record.md rule 18). Shown at the bottom of the client dialog in edit mode; nothing is read until « Voir historique ».
 *
 * Props:
 *   clientId  number   the record whose history is read
 */
import React, { useState } from 'react';
import { clientsApi } from '../services/clientsApi';
import HistoryPanel from './HistoryPanel';

export default function ClientHistorySection({ clientId }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setLoading(true);
    clientsApi.getClientHistory(clientId)
      .then((result) => setEntries((result && result.entries) || []))
      .catch(() => setEntries([]))
      .finally(() => setLoading(false));
  };
  return <HistoryPanel variant="inline" entries={entries} loading={loading} open={open} onToggle={toggle} emptyText="Aucune modification enregistrée." />;
}
