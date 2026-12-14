import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Box, Typography, Button, Card, CardContent, CardMedia, CardActions,
  Grid
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import SwapVertIcon from '@mui/icons-material/SwapVert';
import DeleteIcon from '@mui/icons-material/Delete';
import PageActionBar from '../components/PageActionBar';
import ConfirmDialog from '../components/ConfirmDialog';
import LoadingState from '../components/LoadingState';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import ReorderableList from '../components/ReorderableList';
import UnsavedChangesDialog from '../components/UnsavedChangesDialog';
import { useToast } from '../components/DialogProvider';
import useCrudResource from '../hooks/useCrudResource';
import useDirtyFormGuard from '../hooks/useDirtyFormGuard';
import { catalogueApi } from '../services/catalogueApi';
import { withFrom } from '../utils/navigation';

export default function PropertiesPage() {
  const {
    items: properties,
    loading,
    error: listError,
    reload,
  } = useCrudResource({
    listFn: () => catalogueApi.getProperties(),
    createFn: (payload) => catalogueApi.createProperty(payload),
    updateFn: (id, payload) => catalogueApi.updateProperty(id, payload),
    deleteFn: (id) => catalogueApi.deleteProperty(id),
  });
  const { showError, showSuccess } = useToast();
  const [deleteTarget, setDeleteTarget] = useState(null);
  const navigate = useNavigate();

  // « Ordre » mode (specs/settings/property-display-order.md): the draft only moves rows; the order itself is the server's.
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [orderError, setOrderError] = useState('');
  const ordering = draft !== null;
  const draftIds = useMemo(() => (ordering ? draft.map((p) => p.id) : null), [ordering, draft]);
  const savedIds = useMemo(() => (ordering ? properties.map((p) => p.id) : null), [ordering, properties]);
  const leaveGuard = useDirtyFormGuard({ draft: draftIds, saved: savedIds, navigate });

  const startOrdering = () => { setOrderError(''); setDraft([...properties]); };
  const stopOrdering = () => { setOrderError(''); setDraft(null); };

  const saveOrder = async () => {
    setSaving(true);
    setOrderError('');
    try {
      await catalogueApi.savePropertyOrder(draft.map((p) => p.id));
    } catch (e) {
      setOrderError(e.message || "Impossible d'enregistrer l'ordre des logements.");
      setSaving(false);
      return false;
    }
    // The order is written: a failed re-read shows the page's own load error, never a failed save.
    await reload().catch(() => {});
    setDraft(null);
    setSaving(false);
    showSuccess('Ordre des logements enregistré');
    return true;
  };

  const saveAndLeave = async () => {
    if (await saveOrder()) leaveGuard.confirmLeave();
    else leaveGuard.dismissGuard();
  };

  // Error surfaced via the listError state (useCrudResource re-throws) — swallow the rejection.
  useEffect(() => { reload().catch(() => {}); }, [reload]);

  const handleDeleteProperty = async () => {
    if (!deleteTarget) return;
    try {
      await catalogueApi.deleteProperty(deleteTarget.id);
      setDeleteTarget(null);
      reload();
    } catch (e) {
      showError(e.message || 'Impossible de supprimer le logement.');
    }
  };

  const createProperty = () => navigate(withFrom('/properties/new', '/properties'));

  return (
    <Box>
      <PageActionBar
        title="Logements"
        onSave={ordering ? saveOrder : undefined}
        saveBusy={saving}
        onCancel={ordering ? stopOrdering : undefined}
        cancelDisabled={saving}
        actionsBefore={ordering ? [] : [
          ...(properties.length > 1 ? [{
            node: (
              <Button key="order-properties" size="small" startIcon={<SwapVertIcon />} onClick={startOrdering}>
                Ordre
              </Button>
            ),
          }] : []),
          {
            node: (
              <Button key="create-property" variant="contained" size="small" startIcon={<AddIcon />} onClick={createProperty}>
                Nouveau logement
              </Button>
            ),
          },
        ]}
      />

      {listError && <ErrorAlert message="Impossible de charger les logements." onRetry={() => reload()} sx={{ mb: 3 }} />}
      {loading && <LoadingState label="Chargement des logements…" />}

      {!loading && !listError && properties.length === 0 && (
        <EmptyState
          message="Aucun logement."
          actionLabel="Nouveau logement"
          onAction={createProperty}
        />
      )}

      {ordering && (
        <>
          {orderError && <ErrorAlert message={orderError} sx={{ mb: 2 }} />}
          <Card>
            <ReorderableList
              label="Ordre des logements"
              rows={draft}
              onChange={setDraft}
              getKey={(p) => p.id}
              disabled={saving}
              upLabel={(p) => `Monter · ${p.name}`}
              downLabel={(p) => `Descendre · ${p.name}`}
              renderRow={(p) => (
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body1" noWrap>{p.name}</Typography>
                  <Typography variant="body2" color="text.secondary" noWrap>
                    {p.maxGuests} voyageur{p.maxGuests > 1 ? 's' : ''}
                  </Typography>
                </Box>
              )}
            />
          </Card>
        </>
      )}

      {!ordering && !loading && !listError && properties.length > 0 && (
        <Grid container spacing={3}>
          {properties.map((p) => (
            <Grid key={p.id} size={{ xs: 12, sm: 6, md: 4 }}>
              <Card
                sx={{ cursor: 'pointer', transition: 'box-shadow .1s', '&:hover': { boxShadow: 4 } }}
                onClick={() => navigate(withFrom(`/properties/${p.id}`, '/properties'))}
              >
                {p.photo && <CardMedia component="img" height="180" image={p.photo} alt={p.name} sx={{ objectFit: 'cover' }} />}
                <CardContent>
                  <Typography variant="sectionHeader">{p.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {p.maxGuests} voyageur{p.maxGuests > 1 ? 's' : ''} · {p.maxBabies} bébé{p.maxBabies > 1 ? 's' : ''}
                  </Typography>
                </CardContent>
                <CardActions>
                  <Button size="small" onClick={(e) => { e.stopPropagation(); navigate(withFrom(`/properties/${p.id}`, '/properties')); }}>
                    Configurer
                  </Button>
                  <Button
                    size="small"
                    color="error"
                    startIcon={<DeleteIcon fontSize="small" />}
                    onClick={(e) => { e.stopPropagation(); setDeleteTarget(p); }}
                  >
                    Supprimer
                  </Button>
                </CardActions>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}

      <UnsavedChangesDialog
        open={leaveGuard.guardDialogOpen}
        onStay={leaveGuard.dismissGuard}
        onDiscard={() => { setDraft(null); leaveGuard.confirmLeave(); }}
        onSaveAndQuit={saveAndLeave}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteProperty}
        title="Supprimer le logement"
        message={deleteTarget ? `Supprimer « ${deleteTarget.name} » ?` : ''}
        confirmLabel="Supprimer"
      />
    </Box>
  );
}
