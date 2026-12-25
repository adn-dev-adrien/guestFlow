/**
 * ClientMergeDialog — merges another client record into the one that is open (specs/clients/client-purchases-and-merge.md rules 9-16).
 * The record open is kept; the one picked is merged into it and removed. What moves, which fields are taken and which are left behind is the
 * server's preview; a refusal (« Passage », a record changed since) is shown in the dialog, never as a toast.
 *
 * Props:
 *   open        boolean
 *   clientId    number               the record kept
 *   clientName  string               its name, for the sentence that says what disappears
 *   onClose     () => void
 *   onMerged    (client) => void     the kept client, once the merge is committed
 */
import React, { useEffect, useState } from 'react';
import { Alert, Box, Typography } from '@mui/material';
import FormDialog from './FormDialog';
import ClientPickerField from './ClientPickerField';
import ErrorAlert from './ErrorAlert';
import LoadingState from './LoadingState';
import { clientsApi } from '../services/clientsApi';

const numbers = { fontVariantNumeric: 'tabular-nums' };

function Rows({ title, rows, valueOf }) {
  if (!rows || rows.length === 0) return null;
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="subsectionHeader" component="h3">{title}</Typography>
      {rows.map((row) => (
        <Box key={row.label} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.5 }}>
          <Typography variant="body2">{row.label}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ ...numbers, textAlign: 'right', overflowWrap: 'anywhere' }}>{valueOf(row)}</Typography>
        </Box>
      ))}
    </Box>
  );
}

export default function ClientMergeDialog({ open, clientId, clientName, onClose, onMerged }) {
  const [options, setOptions] = useState([]);
  const [picked, setPicked] = useState(null);
  const [preview, setPreview] = useState({ loading: false, data: null, error: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setPicked(null);
    setPreview({ loading: false, data: null, error: '' });
    clientsApi.getClientPicker()
      .then((result) => { if (current) setOptions(((result && result.options) || []).filter((option) => option.id !== clientId)); })
      .catch(() => { if (current) setPreview({ loading: false, data: null, error: 'Impossible de charger les clients.' }); });
    return () => { current = false; };
  }, [open, clientId]);

  const pick = (next) => {
    setPicked(next);
    if (!next) {
      setPreview({ loading: false, data: null, error: '' });
      return;
    }
    setPreview({ loading: true, data: null, error: '' });
    clientsApi.previewClientMerge(clientId, next.id)
      .then((data) => setPreview({ loading: false, data, error: '' }))
      .catch((err) => setPreview({ loading: false, data: null, error: (err && err.message) || "L'aperçu a échoué." }));
  };

  const confirm = async () => {
    setBusy(true);
    try {
      const client = await clientsApi.mergeClient(clientId, { fromId: picked.id, version: preview.data.version });
      onMerged(client);
    } catch (err) {
      setPreview({ loading: false, data: null, error: (err && err.message) || 'La fusion a échoué.' });
    } finally {
      setBusy(false);
    }
  };

  const { data } = preview;
  const blocked = (data && data.blocked) || [];
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Fusionner une autre fiche dans celle-ci"
      submitLabel="Fusionner"
      onSubmit={confirm}
      submitDisabled={!data || blocked.length > 0}
      submitBusy={busy}
      maxWidth="sm"
    >
      <Box sx={{ pt: 1 }}>
        <ClientPickerField options={options} value={picked} onChange={pick} label="Client à fusionner" />
      </Box>
      {preview.loading && <LoadingState py={2} />}
      {preview.error && <ErrorAlert message={preview.error} sx={{ mt: 2 }} />}
      {blocked.length > 0 && (
        <Alert severity="warning" sx={{ mt: 2 }}>{`La fusion est impossible : des données de l'autre fiche ne peuvent pas être déplacées (${blocked.join(', ')}).`}</Alert>
      )}
      {data && (
        <Box>
          <Typography variant="body2" sx={{ mt: 2 }}>
            La fiche <strong>{data.from.name}</strong> sera versée dans <strong>{clientName}</strong>, puis disparaîtra. Cette action ne peut pas être annulée.
          </Typography>
          <Rows title="Déplacé" rows={data.moves} valueOf={(row) => row.count} />
          <Rows title="Repris de l'autre fiche" rows={data.fieldsTaken} valueOf={(row) => row.value} />
          <Rows title="Renseigné sur les deux, non repris" rows={data.fieldsDropped} valueOf={(row) => row.value} />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
            Les factures déjà émises gardent le nom et l&apos;adresse imprimés.
          </Typography>
        </Box>
      )}
    </FormDialog>
  );
}
