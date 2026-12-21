/**
 * PluginCard — one plugin that is not installed yet, on the « Ajouter un plugin » page
 * (specs/plugins/plugins-list-detail.md rule 15; specs/plugins/plugins-phase-0-foundation.md rules 22–23). An installed plugin has its
 * own page (`PluginDetail`).
 *
 * Props:
 *   plugin    { id, name, description, icon, surfaces, state, outOfPlan, planChip, planHint, offer, dependencies,
 *             actions } as GET /api/plugins returns it — `outOfPlan` marks a plugin the subscription does not include,
 *             `planChip` names the plan that does and `planHint` says how to get it (specs/hosting/control-plane-plans-and-access.md
 *             rules 11–12); `offer` ({ version, requirements, refusal, confirm }) is what an install would bring along
 *             (specs/plugins/plugins-phase-4-registry.md, specs/plugins/plugin-dependencies.md rules 6–8)
 *   busy      boolean   an action on this card is running
 *   error     string?   refusal or failure message, shown in red under the card
 *   onAction  (action: 'install', options?: { withRequirements }) => void
 */
import React, { useState } from 'react';
import {
  Box, Button, Card, CardActionArea, Chip, Collapse, Stack, Typography,
} from '@mui/material';
import PluginIcon from './PluginIcon';
import StatusBadge from './StatusBadge';
import ConfirmDialog from './ConfirmDialog';

export default function PluginCard({ plugin, busy = false, error = null, onAction }) {
  const [open, setOpen] = useState(false);
  const [confirmRequirements, setConfirmRequirements] = useState(false);
  const offer = plugin.offer || null;
  const requirements = (offer && offer.requirements) || [];
  const offerRefusal = offer && offer.refusal ? offer.refusal.message : null;
  const outOfPlan = Boolean(plugin.outOfPlan);
  const requires = (plugin.dependencies && plugin.dependencies.requires) || [];
  const usedBy = (plugin.dependencies && plugin.dependencies.usedBy) || [];

  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ p: 1.5, alignItems: { sm: 'center' } }}>
        <CardActionArea
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          sx={{ flex: 1, minWidth: 0, borderRadius: 1, p: 0.5, display: 'flex', gap: 1.5, alignItems: 'center', justifyContent: 'flex-start' }}
        >
          <Box sx={(t) => ({
            flex: 'none', width: 40, height: 40, borderRadius: 2, display: 'grid', placeItems: 'center',
            bgcolor: t.palette.action.hover, color: 'primary.main',
          })}
          >
            <PluginIcon name={plugin.icon} fontSize="small" />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            {/* The version flows after the name inside one line of text: as a flex sibling it dropped
                onto its own line whenever the name and the button filled the row (2026-10-27 audit). */}
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {plugin.name}
              {plugin.version && (
                <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400, whiteSpace: 'nowrap' }}>
                  {plugin.version}
                </Typography>
              )}
            </Typography>
            <Typography variant="body2" color="text.secondary">{plugin.description}</Typography>
            {outOfPlan && plugin.planChip && (
              <Chip size="small" label={plugin.planChip} sx={{ mt: 0.5, fontWeight: 700 }} />
            )}
            {offerRefusal && !outOfPlan && (
              <Typography variant="body2" color="warning.dark" sx={{ mt: 0.5 }}>{offerRefusal}</Typography>
            )}
            {(requires.length > 0 || usedBy.length > 0) && (
              <Box sx={{ mt: 0.5, display: 'flex', flexDirection: 'column', gap: 0.5, alignItems: 'flex-start' }}>
                {requires.map((r) => (
                  <Box key={r.id} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
                    <Typography variant="caption" color="text.secondary">
                      Nécessite <b>{r.name}</b>
                    </Typography>
                    {r.label && <StatusBadge wrap status={r.status === 'missing' ? 'neutral' : 'warning'} label={r.label} />}
                  </Box>
                ))}
                {usedBy.length > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    Utilisé par {usedBy.map((u) => u.label).join(', ')}
                  </Typography>
                )}
              </Box>
            )}
            {outOfPlan && plugin.planHint && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{plugin.planHint}</Typography>
            )}
          </Box>
        </CardActionArea>
        <Button
          variant="contained"
          disabled={outOfPlan || busy || Boolean(offerRefusal)}
          onClick={() => (requirements.length ? setConfirmRequirements(true) : onAction('install'))}
          sx={{ minHeight: 44, flex: 'none', width: { xs: '100%', sm: 'auto' } }}
        >
          Installer
        </Button>
      </Stack>
      <ConfirmDialog
        open={confirmRequirements}
        onClose={() => setConfirmRequirements(false)}
        onConfirm={() => { setConfirmRequirements(false); onAction('install', { withRequirements: requirements.map((r) => r.id) }); }}
        title={offer && offer.confirm ? offer.confirm.title : ''}
        message={offer && offer.confirm ? offer.confirm.message : ''}
        confirmLabel={offer && offer.confirm ? offer.confirm.label : ''}
        confirmColor="primary"
      />
      {error && (
        <Typography role="alert" variant="body2" color="error" sx={{ px: 2, pb: 1.5, fontWeight: 600 }}>
          {error}
        </Typography>
      )}
      <Collapse in={open && plugin.surfaces.length > 0} unmountOnExit>
        <Box sx={{ px: 2, pb: 2, pt: 1, borderTop: 1, borderColor: 'divider', borderTopStyle: 'dashed' }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }}>Ce qu’il ajoute</Typography>
          <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
            {plugin.surfaces.map((s) => <Typography component="li" variant="body2" key={s}>{s}</Typography>)}
          </Box>
        </Box>
      </Collapse>
    </Card>
  );
}
