/**
 * PluginCard — one plugin on the Plugins page (specs/plugins/plugins-phase-0-foundation.md rules 22–23;
 * specs/plugins/plugins-phase-1-sdk.md rules 4 and 21–22; specs/hosting/control-plane-plans-and-access.md rules 11–12).
 * Feature-specific: only the Plugins page lists plugins.
 *
 * Props:
 *   plugin    { id, name, description, icon, surfaces, state, blocker, erasable, data, outOfPlan,
 *             planChip, planHint } as GET /api/plugins returns it — `data` lists what an erasure
 *             would take, a line with `warning: true` being shown apart, before the choice; `outOfPlan` marks a plugin the subscription does not include, `planChip`
 *             names the plan that does and `planHint` says how to get it
 *             — and since specs/plugins/plugins-phase-4-registry.md: `version`, `update` ({ version,
 *             changelog, refusal } | null), `offer` ({ version, requirements, refusal } for an available
 *             plugin), `incompatible` ({ message, compatibleVersion } | null), `rollback` ({ version,
 *             label, refusal } | null)
 *   busy      boolean   an action on this card is running
 *   error     string?   refusal or failure message, shown in red under the card
 *   bundleFailed boolean the browser could not load this plugin's bundle (rule 18)
 *   specs/plugins/plugin-dependencies.md rules 6–8: `dependencies` ({ requires: [{ id, name, status, label,
 *             updateAvailable }], usedBy: [{ id, name, state, label }] }) is printed under the
 *             description; `actions` ({ activate, deactivate, uninstall }, each { allowed, blockedBy,
 *             alsoActivates?, alsoDeactivates? }) says what the buttons would refuse before the click
 *             and which plugins a confirmed action takes along; `confirm` ({ title, message, label }) is
 *             the server's text for the confirmation dialogs (also `offer.confirm` for an install).
 *   onAction  (action: 'install'|'activate'|'deactivate'|'uninstall'|'update'|'rollback',
 *             options?: { purge, withRequirements, withDependents, version }) => void
 *   onOpenUpdate () => void  the « Mise à jour x.y.z » chip: opens the update dialog (rule 20)
 *   onOpenSettings (path) => void  the « Configurer » / « Réglages » button: opens the place the
 *             server names in `plugin.setup` ({ needed, label, path, action }) —
 *             specs/plugins/plugins-phase-0-foundation.md rule 25. « Désactiver » and « Désinstaller »
 *             live in the ⋯ menu of every installed card, each with a confirmation dialog; when the server refuses one
 *             (`blocker`, `actions.uninstall.blockedBy`) the menu item says why — specs/plugins/plugins-phase-0-foundation.md rule 33.
 */
import React, { useState } from 'react';
import {
  Box, Button, Card, CardActionArea, Checkbox, Chip, Collapse, FormControlLabel, IconButton, ListItemText, Menu, MenuItem, Stack, Typography,
} from '@mui/material';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt';
import HotTubIcon from '@mui/icons-material/HotTub';
import LocalLaundryServiceIcon from '@mui/icons-material/LocalLaundryService';
import LanguageIcon from '@mui/icons-material/Language';
import KeyIcon from '@mui/icons-material/Key';
import UmbrellaIcon from '@mui/icons-material/Umbrella';
import PaymentsIcon from '@mui/icons-material/Payments';
import EventIcon from '@mui/icons-material/Event';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import MeetingRoomIcon from '@mui/icons-material/MeetingRoom';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import SchoolIcon from '@mui/icons-material/School';
import ThunderstormIcon from '@mui/icons-material/Thunderstorm';
import MarkEmailReadIcon from '@mui/icons-material/MarkEmailRead';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import TravelExploreIcon from '@mui/icons-material/TravelExplore';
import ExtensionIcon from '@mui/icons-material/Extension';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import StatusBadge from './StatusBadge';
import ConfirmDialog from './ConfirmDialog';

const ICONS = {
  'hot-tub': HotTubIcon,
  laundry: LocalLaundryServiceIcon,
  language: LanguageIcon,
  key: KeyIcon,
  umbrella: UmbrellaIcon,
  payments: PaymentsIcon,
  event: EventIcon,
  book: MenuBookIcon,
  door: MeetingRoomIcon,
  'trending-up': TrendingUpIcon,
  school: SchoolIcon,
  thunderstorm: ThunderstormIcon,
  mail: MarkEmailReadIcon,
  bookmark: BookmarkIcon,
  'travel-explore': TravelExploreIcon,
};

export default function PluginCard({
  plugin, busy = false, error = null, bundleFailed = false, onAction, onOpenUpdate, onOpenSettings = () => {},
}) {
  const [open, setOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [erase, setErase] = useState(false);
  const [confirmRequirements, setConfirmRequirements] = useState(false);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const [confirmActivate, setConfirmActivate] = useState(false);
  const Icon = ICONS[plugin.icon] || ExtensionIcon;
  const installed = plugin.state !== 'available';
  const failed = plugin.state === 'failed' || (installed && bundleFailed);
  const incompatible = plugin.state === 'incompatible';
  const offer = plugin.offer || null;
  const requirements = (offer && offer.requirements) || [];
  const offerRefusal = !installed && offer && offer.refusal ? offer.refusal.message : null;
  const update = plugin.update && !incompatible ? plugin.update : null;
  const outOfPlan = Boolean(plugin.outOfPlan);
  const eraseLines = (plugin.data || []).filter((line) => !line.warning).map((line) => line.label).join(' · ');
  // specs/plugins/plugins-phase-3b-neat.md rule 18 — what an erasure cannot undo elsewhere (Neat: subscriptions
  // that stay in force at Neat), said before the operator chooses.
  const eraseWarnings = (plugin.data || []).filter((line) => line.warning);

  // Rule 8: a refusal is said before the click, and the buttons it would refuse are disabled.
  const actions = plugin.actions || {};
  const requires = (plugin.dependencies && plugin.dependencies.requires) || [];
  const usedBy = (plugin.dependencies && plugin.dependencies.usedBy) || [];
  const activateBlockedBy = (actions.activate && actions.activate.blockedBy) || null;
  const activateConfirm = (actions.activate && actions.activate.confirm) || null;
  const deactivateBlockedBy = (actions.deactivate && actions.deactivate.blockedBy) || (plugin.blocker && plugin.blocker.message) || null;
  const deactivateConfirm = (actions.deactivate && actions.deactivate.confirm) || null;
  const cascades = Boolean(actions.deactivate && actions.deactivate.alsoDeactivates && actions.deactivate.alsoDeactivates.length);
  const uninstallBlockedBy = (actions.uninstall && actions.uninstall.blockedBy) || (plugin.blocker && plugin.blocker.message) || null;
  const blocked = Boolean(deactivateBlockedBy);
  const active = plugin.state === 'active' && !failed && !incompatible;
  const setup = plugin.setup || {};
  // Rule 25 — an active plugin's useful action is its settings; switching it off waits in ⋯.
  const primary = failed || incompatible || plugin.state === 'active' ? null : plugin.state === 'available'
    ? { action: 'install', label: 'Installer', variant: 'contained' }
    : { action: 'activate', label: 'Activer', variant: 'contained' };

  const act = (action, options) => {
    setErase(false);
    onAction(action, options);
  };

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
            bgcolor: t.palette.primary.soft || t.palette.action.hover, color: 'primary.main',
          })}
          >
            <Icon fontSize="small" />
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
            {installed && outOfPlan && (
              <Box sx={{ mt: 0.5, display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
                <StatusBadge status="warning" label="Désactivé — hors forfait" />
                <Typography variant="caption" color="text.secondary">Données conservées</Typography>
              </Box>
            )}
            {installed && !outOfPlan && (
              <Box sx={{ mt: 0.5 }}>
                <StatusBadge
                  wrap
                  status={failed || incompatible ? 'error' : active ? (setup.needed ? 'warning' : 'success') : 'neutral'}
                  label={incompatible ? 'Incompatible avec cette version' : failed ? 'Erreur' : active ? setup.label || 'Actif' : 'Inactif'}
                />
              </Box>
            )}
            {!installed && outOfPlan && plugin.planChip && (
              <Chip size="small" label={plugin.planChip} sx={{ mt: 0.5, fontWeight: 700 }} />
            )}
            {failed && (
              <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
                {bundleFailed && plugin.state !== 'failed' ? 'Échec du chargement.' : 'Échec du démarrage.'}
              </Typography>
            )}
            {incompatible && plugin.incompatible && plugin.incompatible.code !== 'REQUIREMENT_MISSING' && plugin.incompatible.message !== 'Incompatible avec cette version.' && (
              <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>{plugin.incompatible.message}</Typography>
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
                    {r.updateAvailable && <StatusBadge status="info" label={`Mise à jour de ${r.name} disponible`} />}
                  </Box>
                ))}
                {usedBy.length > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    Utilisé par {usedBy.map((u) => u.label).join(', ')}
                  </Typography>
                )}
              </Box>
            )}
            {!installed && outOfPlan && plugin.planHint && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>{plugin.planHint}</Typography>
            )}
          </Box>
        </CardActionArea>
        {!installed && outOfPlan && (
          <Button variant="contained" disabled sx={{ minHeight: 44, flex: 'none', width: { xs: '100%', sm: 'auto' } }}>Installer</Button>
        )}
        {incompatible && plugin.incompatible && plugin.incompatible.compatibleVersion && !outOfPlan && (
          <Button
            variant="contained"
            disabled={busy}
            onClick={() => act('update', { version: plugin.incompatible.compatibleVersion })}
            sx={{ minHeight: 44, flex: 'none', width: { xs: '100%', sm: 'auto' } }}
          >
            {`Installer la version ${plugin.incompatible.compatibleVersion}`}
          </Button>
        )}
        {installed && (
          <Stack direction="row" spacing={1} sx={{ flex: 'none', alignItems: 'center', justifyContent: 'flex-end', width: { xs: '100%', sm: 'auto' } }}>
            {!outOfPlan && active && setup.action && setup.path && (
              <Button
                variant={setup.needed ? 'contained' : 'outlined'}
                onClick={() => onOpenSettings(setup.path)}
                sx={{ minHeight: 44, flex: { xs: 1, sm: 'none' } }}
              >
                {setup.action}
              </Button>
            )}
            <IconButton
              aria-label={`Plus d’actions : ${plugin.name}`}
              aria-haspopup="menu"
              aria-expanded={Boolean(menuAnchor)}
              onClick={(e) => setMenuAnchor(e.currentTarget)}
              disabled={busy}
              sx={{ minWidth: 44, minHeight: 44, border: 1, borderColor: 'divider' }}
            >
              <MoreHorizIcon />
            </IconButton>
            <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
              {!outOfPlan && active && (
                <MenuItem
                  disabled={blocked}
                  onClick={() => { setMenuAnchor(null); setConfirmOff(true); }}
                  sx={{ minHeight: 44, color: 'error.main', whiteSpace: 'normal', maxWidth: 320 }}
                >
                  <ListItemText
                    primary="Désactiver…"
                    secondary={blocked ? deactivateBlockedBy : null}
                    slotProps={{ secondary: { sx: { color: 'warning.dark', opacity: 1 } } }}
                  />
                </MenuItem>
              )}
              <MenuItem
                disabled={Boolean(uninstallBlockedBy)}
                onClick={() => { setMenuAnchor(null); setConfirmUninstall(true); }}
                sx={{ minHeight: 44, color: 'error.main', whiteSpace: 'normal', maxWidth: 320 }}
              >
                <ListItemText
                  primary="Désinstaller…"
                  secondary={uninstallBlockedBy}
                  slotProps={{ secondary: { sx: { color: 'warning.dark', opacity: 1 } } }}
                />
              </MenuItem>
            </Menu>
          </Stack>
        )}
        {!outOfPlan && primary && (
          <Button
            variant={primary.variant}
            disabled={busy || (primary.action === 'install' && Boolean(offerRefusal)) || (primary.action === 'activate' && Boolean(activateBlockedBy))}
            onClick={() => {
              if (primary.action === 'install' && requirements.length) setConfirmRequirements(true);
              else if (primary.action === 'activate' && activateConfirm) setConfirmActivate(true);
              else act(primary.action);
            }}
            sx={{ minHeight: 44, flex: 'none', width: { xs: '100%', sm: 'auto' } }}
          >
            {primary.label}
          </Button>
        )}
      </Stack>
      {!outOfPlan && primary && primary.action === 'activate' && activateBlockedBy && (
        <Typography variant="body2" color="warning.dark" sx={{ px: 2, pb: 1.5 }}>{activateBlockedBy}</Typography>
      )}
      {update && !outOfPlan && (
        <Box sx={{ px: 1.5, pb: 1.5, mt: -0.5, pl: { sm: 8.5 } }}>
          <Chip
            color="primary"
            icon={<SystemUpdateAltIcon />}
            label={`Mise à jour ${update.version}`}
            onClick={onOpenUpdate}
            disabled={busy}
            sx={{ minHeight: 36, fontWeight: 700 }}
          />
        </Box>
      )}
      <ConfirmDialog
        open={confirmOff}
        onClose={() => setConfirmOff(false)}
        onConfirm={() => { setConfirmOff(false); act('deactivate', cascades ? { withDependents: actions.deactivate.alsoDeactivates.map((d) => d.id) } : undefined); }}
        title={deactivateConfirm ? deactivateConfirm.title : `Désactiver ${plugin.name} ?`}
        message={deactivateConfirm ? deactivateConfirm.message : 'Ce qu’il ajoute s’arrête. Ses réglages et ses données sont gardés : le réactiver remet tout en place.'}
        confirmLabel={deactivateConfirm ? deactivateConfirm.label : 'Désactiver'}
        cancelLabel="Garder"
        confirmColor="error"
      />
      <ConfirmDialog
        open={confirmUninstall}
        onClose={() => { setConfirmUninstall(false); setErase(false); }}
        onConfirm={() => { setConfirmUninstall(false); act('uninstall', erase ? { purge: true } : undefined); }}
        title={`Désinstaller ${plugin.name} ?`}
        message={`${active ? 'Ce qu’il ajoute s’arrête. ' : ''}${erase ? 'Il retourne dans Disponibles.' : 'Il retourne dans Disponibles ; ses réglages et ses données sont gardés, le réinstaller remet tout en place.'}`}
        details={plugin.erasable ? (
          <>
            {eraseWarnings.map((line) => (
              <Stack key={line.label} direction="row" spacing={1} sx={{ alignItems: 'flex-start', mb: 1, color: 'warning.dark' }}>
                <WarningAmberIcon fontSize="small" sx={{ mt: '2px' }} />
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{line.label}</Typography>
              </Stack>
            ))}
            <FormControlLabel
              sx={{ display: 'flex', minHeight: 44 }}
              control={<Checkbox checked={erase} onChange={(e) => setErase(e.target.checked)} />}
              label="Effacer aussi ses données"
            />
            {erase && (
              <Typography variant="body2" color="error" sx={{ fontWeight: 600 }}>
                {eraseLines ? `Seront effacés : ${eraseLines}. ` : ''}C’est définitif.
              </Typography>
            )}
          </>
        ) : null}
        confirmLabel={erase ? 'Désinstaller et effacer' : 'Désinstaller'}
        cancelLabel="Garder"
        confirmColor="error"
      />
      {plugin.rollback && (
        <ConfirmDialog
          open={confirmRollback}
          onClose={() => setConfirmRollback(false)}
          onConfirm={() => { setConfirmRollback(false); act('rollback'); }}
          title={`Revenir à ${plugin.name} ${plugin.rollback.version}`}
          message="GuestFlow redémarre."
          confirmLabel="Revenir"
          confirmColor="primary"
        />
      )}
      <ConfirmDialog
        open={confirmActivate}
        onClose={() => setConfirmActivate(false)}
        onConfirm={() => { setConfirmActivate(false); act('activate', { withRequirements: actions.activate.alsoActivates.map((a) => a.id) }); }}
        title={activateConfirm ? activateConfirm.title : ''}
        message={activateConfirm ? activateConfirm.message : ''}
        confirmLabel={activateConfirm ? activateConfirm.label : ''}
        confirmColor="primary"
      />
      <ConfirmDialog
        open={confirmRequirements}
        onClose={() => setConfirmRequirements(false)}
        onConfirm={() => { setConfirmRequirements(false); act('install', { withRequirements: requirements.map((r) => r.id) }); }}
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
      <Collapse in={open} unmountOnExit>
        <Box sx={{ px: 2, pb: 2, pt: 1, borderTop: 1, borderColor: 'divider', borderTopStyle: 'dashed' }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }}>Ce qu’il ajoute</Typography>
          <Box component="ul" sx={{ m: 0, mt: 0.5, mb: installed ? 1.5 : 0, pl: 2.5 }}>
            {plugin.surfaces.map((s) => <Typography component="li" variant="body2" key={s}>{s}</Typography>)}
          </Box>
          {installed && plugin.rollback && (
            <Box sx={{ mb: 1.5 }}>
              <Button
                variant="outlined"
                disabled={busy || Boolean(plugin.rollback.refusal)}
                onClick={() => setConfirmRollback(true)}
                sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}
              >
                Revenir à la version précédente
              </Button>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{plugin.rollback.refusal ? plugin.rollback.refusal.message : plugin.rollback.label}</Typography>
            </Box>
          )}
          {installed && (
            <>
              <Button
                color="error"
                variant="outlined"
                disabled={busy || Boolean(uninstallBlockedBy)}
                onClick={() => setConfirmUninstall(true)}
                sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}
              >
                Désinstaller
              </Button>
              {uninstallBlockedBy && (
                <Typography variant="body2" color="warning.dark" sx={{ mt: 0.5 }}>{uninstallBlockedBy}</Typography>
              )}
            </>
          )}
        </Box>
      </Collapse>
    </Card>
  );
}
