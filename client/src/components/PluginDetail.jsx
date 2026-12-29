/**
 * PluginDetail — the page of one installed plugin (specs/plugins/plugins-list-detail.md rules 6–12, 14): its header
 * (icon, name, version, state, the switch « Actif », the ⋯ menu), « À faire », « Réglages », « Où le retrouver »,
 * « Logements rattachés » and its dependencies. What the plugin lets the operator set is drawn by its own
 * contributions to the slot `settings.integrations` (`sections`) and, when the settings also have a page of their
 * own (`settingsPath`), by « Ouvrir les réglages » (alone when the plugin contributes nothing).
 *
 * Props:
 *   plugin       as GET /api/plugins returns it — name, version, description, icon, state, blocker, erasable, data,
 *                outOfPlan, setup, surfaces, surfacePaths, settingsPath, propertyLinks, dependencies, actions,
 *                update ({ version, changelog, refusal, installable }),
 *                rollback, incompatible (specs/plugins/plugin-dependencies.md rules 6–8)
 *   busy         boolean   an action on this plugin is running
 *   error        string?   refusal or failure message of the last action
 *   bundleFailed boolean   the browser could not load this plugin's bundle
 *   manageable   boolean   the administrator manages the plugins here: false on an operator-managed space, which
 *                keeps the page and hides the switch, the ⋯ menu and the update (rule 15)
 *   hidden       boolean   the page is mounted but not shown (a draft survives a switch of plugin)
 *   sections     [{ key, Component, appliedAtOnce? }]  the plugin's settings contributions, in their order
 *   bindCard     (key) => { ref, onDirtyChange }       wires a contribution to the page's single Save
 *   onAction     (action: 'activate'|'deactivate'|'uninstall'|'update'|'rollback', options?) => void
 *   updateDisabled boolean another update is running (one at a time)
 *   onUpdate     () => void  « Mettre à jour » (specs/plugins/plugin-updates-signalled.md rule 10)
 */
import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import {
  Box, Button, Checkbox, FormControlLabel, IconButton, Link, ListItemText, Menu, MenuItem, Stack, Switch, Typography,
} from '@mui/material';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import Panel from './Panel';
import PluginIcon from './PluginIcon';
import StatusBadge from './StatusBadge';
import ConfirmDialog from './ConfirmDialog';
import UpdateActions, { offeredUpdate } from './UpdateActions';
import { Contribution } from '../plugins/sdk/Slot';
import { isPlainClick, navigateThroughGuard } from '../utils/guardedNavigation';

const upperFirst = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

function GuardedLink({ to, children }) {
  const navigate = useNavigate();
  return (
    <Link
      href={to}
      onClick={(e) => { if (isPlainClick(e)) { e.preventDefault(); navigateThroughGuard(navigate, to); } }}
      sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}
    >
      {children}
    </Link>
  );
}

export default function PluginDetail({
  plugin, busy = false, error = null, bundleFailed = false, manageable = true, hidden = false,
  sections = [], bindCard, onAction, updateDisabled = false, onUpdate,
}) {
  const [menuAnchor, setMenuAnchor] = useState(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [erase, setErase] = useState(false);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const [confirmActivate, setConfirmActivate] = useState(false);
  const failed = plugin.state === 'failed' || bundleFailed;
  const incompatible = plugin.state === 'incompatible';
  const outOfPlan = Boolean(plugin.outOfPlan);
  const active = (plugin.state ?? 'active') === 'active' && !failed && !incompatible;
  const update = offeredUpdate(plugin, manageable);
  const eraseLines = (plugin.data || []).filter((line) => !line.warning).map((line) => line.label).join(' · ');
  const eraseWarnings = (plugin.data || []).filter((line) => line.warning);
  const setup = plugin.setup || {};
  const actions = plugin.actions || {};
  const requires = (plugin.dependencies && plugin.dependencies.requires) || [];
  const usedBy = (plugin.dependencies && plugin.dependencies.usedBy) || [];
  const activateBlockedBy = (actions.activate && actions.activate.blockedBy) || null;
  const activateConfirm = (actions.activate && actions.activate.confirm) || null;
  const deactivateBlockedBy = (actions.deactivate && actions.deactivate.blockedBy) || (plugin.blocker && plugin.blocker.message) || null;
  const deactivateConfirm = (actions.deactivate && actions.deactivate.confirm) || null;
  const cascades = Boolean(actions.deactivate && actions.deactivate.alsoDeactivates && actions.deactivate.alsoDeactivates.length);
  const uninstallBlockedBy = (actions.uninstall && actions.uninstall.blockedBy) || (plugin.blocker && plugin.blocker.message) || null;
  const switchBlockedBy = active ? deactivateBlockedBy : activateBlockedBy;
  const showSwitch = manageable && !failed && !incompatible;
  const chip = plugin.badge;
  const found = (plugin.surfaces || []).length > 0;
  const links = plugin.propertyLinks || [];

  const act = (action, options) => {
    setErase(false);
    onAction(action, options);
  };
  const toggle = () => {
    if (active) setConfirmOff(true);
    else if (activateConfirm) setConfirmActivate(true);
    else act('activate');
  };

  return (
    <Box
      hidden={hidden}
      aria-label={plugin.name}
      role="region"
      sx={{
        display: hidden ? 'none' : 'flex',
        flexDirection: 'column',
        gap: 2,
        minWidth: 0,
        animation: 'gfPluginPageIn 160ms ease-out',
        '@keyframes gfPluginPageIn': { from: { opacity: 0 }, to: { opacity: 1 } },
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      <Panel>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
            <Box sx={(t) => ({ flex: 'none', width: 40, height: 40, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: t.palette.action.hover, color: 'primary.main' })}>
              <PluginIcon name={plugin.icon} fontSize="small" />
            </Box>
            <Box sx={{ flex: 1, minWidth: 160 }}>
              <Typography variant="sectionHeader" component="h2" sx={{ overflowWrap: 'anywhere' }}>
                {plugin.name}
                {plugin.version && (
                  <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1, fontWeight: 400, whiteSpace: 'nowrap' }}>
                    {plugin.version}
                  </Typography>
                )}
              </Typography>
            </Box>
            {outOfPlan
              ? <StatusBadge status="warning" label="Désactivé — hors forfait" />
              : (chip && <StatusBadge status={chip.tone} label={chip.label} />)}
            {showSwitch && (
              <FormControlLabel
                sx={{ m: 0, minHeight: 44 }}
                label="Actif"
                control={<Switch checked={active} onChange={toggle} disabled={busy || outOfPlan || Boolean(switchBlockedBy)} />}
              />
            )}
            {manageable && (
              <>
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
                  {plugin.rollback && (
                    <MenuItem
                      disabled={Boolean(plugin.rollback.refusal)}
                      onClick={() => { setMenuAnchor(null); setConfirmRollback(true); }}
                      sx={{ minHeight: 44, whiteSpace: 'normal', maxWidth: 320 }}
                    >
                      <ListItemText
                        primary={`Revenir à la version ${plugin.rollback.version}`}
                        secondary={plugin.rollback.refusal ? plugin.rollback.refusal.message : null}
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
              </>
            )}
          </Stack>
          <Typography variant="body2" color="text.secondary">{plugin.description}</Typography>
          {manageable && switchBlockedBy && !outOfPlan && (
            <Typography variant="body2" color="warning.dark">{switchBlockedBy}</Typography>
          )}
          {outOfPlan && plugin.planHint && <Typography variant="body2" color="text.secondary">{plugin.planHint}</Typography>}
          {failed && (
            <Typography variant="body2" color="error">
              {bundleFailed && plugin.state !== 'failed' ? 'Échec du chargement.' : 'Échec du démarrage.'}
              {plugin.failureReason && <Box component="span" sx={{ display: 'block', color: 'text.secondary', overflowWrap: 'anywhere' }}>{plugin.failureReason}</Box>}
            </Typography>
          )}
          {incompatible && plugin.incompatible && (
            <>
              <Typography variant="body2" color="error">{plugin.incompatible.message}</Typography>
              {manageable && plugin.incompatible.compatibleVersion && !outOfPlan && (
                <Button
                  variant="contained"
                  disabled={busy}
                  onClick={() => act('update', { version: plugin.incompatible.compatibleVersion })}
                  sx={{ minHeight: 44, alignSelf: 'flex-start' }}
                >
                  {`Installer la version ${plugin.incompatible.compatibleVersion}`}
                </Button>
              )}
            </>
          )}
          {update && (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1 }}>
              <StatusBadge status="info" label={update.version} />
              {update.installable && (
                <UpdateActions
                  name={plugin.name}
                  notes={update.changelog}
                  action={(
                    <Button variant="outlined" onClick={onUpdate} disabled={busy || updateDisabled} aria-label={`Mettre à jour ${plugin.name}`} sx={{ minHeight: 44 }}>
                      Mettre à jour
                    </Button>
                  )}
                />
              )}
            </Box>
          )}
          {update && !update.installable && update.refusal && (
            <Typography variant="body2" color="warning.dark">{update.refusal.message}</Typography>
          )}
          {(requires.length > 0 || usedBy.length > 0) && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, alignItems: 'flex-start' }}>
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
          {error && <Typography role="alert" variant="body2" color="error" sx={{ fontWeight: 600 }}>{error}</Typography>}
        </Stack>
      </Panel>

      {active && setup.needed && (
        <Panel label="À faire">
          <Typography variant="body2">{upperFirst(setup.missing || setup.label)}</Typography>
        </Panel>
      )}

      {active && plugin.settingsPath && sections.length === 0 && (
        <Panel label="Réglages">
          <GuardedLink to={plugin.settingsPath}>
            Ouvrir les réglages
            <OpenInNewIcon fontSize="small" sx={{ ml: 0.5 }} />
          </GuardedLink>
        </Panel>
      )}

      {active && sections.length > 0 && (
        <Box component="section" aria-label="Réglages">
          <Typography variant="panelLabel" component="h3" sx={{ display: 'block', mb: 1 }}>Réglages</Typography>
          {sections.map(({ key, Component, appliedAtOnce }) => (
            <Box key={key}>
              {appliedAtOnce && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>Appliqué immédiatement</Typography>}
              <Contribution pluginId={plugin.id}>
                <Component {...bindCard(key)} />
              </Contribution>
            </Box>
          ))}
          {plugin.settingsPath && (
            <GuardedLink to={plugin.settingsPath}>
              Ouvrir les réglages
              <OpenInNewIcon fontSize="small" sx={{ ml: 0.5 }} />
            </GuardedLink>
          )}
        </Box>
      )}

      {found && (
        <Panel label="Où le retrouver">
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {plugin.surfaces.map((surface) => (
              <Typography component="li" variant="body2" key={surface}>
                {(plugin.surfacePaths || {})[surface]
                  ? <GuardedLink to={plugin.surfacePaths[surface]}>{surface}</GuardedLink>
                  : surface}
              </Typography>
            ))}
          </Box>
        </Panel>
      )}

      {active && links.length > 0 && (
        <Panel label="Logements rattachés">
          <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {links.map((line) => (
              <Box
                component="li"
                key={line.propertyId}
                sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, minHeight: 44, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <GuardedLink to={line.path}>{line.propertyName}</GuardedLink>
                </Box>
                <Typography variant="body2" color={line.value ? 'text.primary' : 'text.secondary'} sx={{ overflowWrap: 'anywhere', textAlign: 'right' }}>
                  {line.value || 'non renseigné'}
                </Typography>
              </Box>
            ))}
          </Box>
        </Panel>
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
        message={`${active ? 'Ce qu’il ajoute s’arrête. ' : ''}${erase ? 'Il retourne dans les plugins à ajouter.' : 'Il retourne dans les plugins à ajouter ; ses réglages et ses données sont gardés, le réinstaller remet tout en place.'}`}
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
    </Box>
  );
}
