/**
 * PluginsPage — Paramètres › Plugins, one page in list and detail (specs/plugins/plugins-list-detail.md).
 *
 * `/parametres/plugins` lists the installed plugins by theme; `/parametres/plugins/<id>` is the page of one plugin
 * (side by side from 900 px, one screen each below, a back arrow to the list); `/parametres/plugins/ajouter`
 * lists those still to install. Every lifecycle action is immediate (no Save): the server answers with the new
 * state, or a refusal the page shows in red. After each change the auth context is refreshed, so the menu and
 * every PluginGate follow without a reload.
 *
 * The settings a plugin contributes to the slot `settings.integrations` are drawn on its page; the bar's single Save
 * writes every plugin page that holds a draft, in the list's order, and stops on the first refusal, which opens its
 * page (rule 13). A page mounts when first opened and stays, so a draft survives a switch of plugin.
 *
 * specs/plugins/plugins-phase-4-registry.md rules 9, 13, 18, 20–22: a plugin shows its version and, when a newer one is
 * offered, a « Mise à jour x.y.z » chip opening the update dialog; a banner offers « Tout mettre à jour »;
 * « Rechercher des mises à jour » reads the registry again. An update restarts the instance: the page says
 * « Redémarrage en cours » and reloads once the server answers again. An install in a release reloads the page,
 * so the browser loads the new plugin's bundle.
 *
 * specs/plugins/plugins-phase-0-foundation.md rule 33: a successful uninstall says so in a toast whose « Voir »
 * opens « Ajouter un plugin » on that plugin.
 *
 * Props (tests only): onReload(to?) — what « reload » means (default: window.location.assign(to), or reload without `to`);
 * pollMs — the restart poll interval; restartTimeoutMs — how long before the wait says it is long.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useTheme } from '@mui/material/styles';
import { Alert, Backdrop, Box, Button, CircularProgress, Typography, useMediaQuery } from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import PageActionBar from '../components/PageActionBar';
import SettingsFormPage from '../components/SettingsFormPage';
import PluginList from '../components/PluginList';
import PluginDetail from '../components/PluginDetail';
import PluginAvailableList from '../components/PluginAvailableList';
import PluginUpdateDialog from '../components/PluginUpdateDialog';
import TabDot from '../components/TabDot';
import ErrorAlert from '../components/ErrorAlert';
import LoadingState from '../components/LoadingState';
import { useToast } from '../components/DialogProvider';
import { useAuth } from '../hooks/useAuth';
import useLatestRequest from '../hooks/useLatestRequest';
import useSettingsForm from '../hooks/useSettingsForm';
import { useSlot } from '../plugins/sdk/useSlot';
import { BUNDLE_FAILURES } from '../plugins/runtimeModules';
import { pluginsApi } from '../services/pluginsApi';
import { settingsApi } from '../services/settingsApi';

const ACTIONS = {
  install: 'installPlugin',
  activate: 'activatePlugin',
  deactivate: 'deactivatePlugin',
  uninstall: 'uninstallPlugin',
  update: 'updatePlugin',
  rollback: 'rollbackPlugin',
};
const run = (action, id, options) => (options ? pluginsApi[ACTIONS[action]](id, options) : pluginsApi[ACTIONS[action]](id));

const RESTART_POLL_MS = 1500;
const RESTART_TIMEOUT_MS = 90_000;
const PLUGINS = '/parametres/plugins';
const ADD = 'ajouter';
const reloadPage = (to) => (to ? window.location.assign(to) : window.location.reload());
const startTime = () => settingsApi.getRuntimeVersion().then((v) => v.startedAt).catch(() => null);

/** The contributions of the slot `settings.integrations`, by plugin, each in its `order`. */
function sectionsByPlugin(sections) {
  const byPlugin = new Map();
  sections.forEach((section) => {
    if (!byPlugin.has(section.pluginId)) byPlugin.set(section.pluginId, []);
    byPlugin.get(section.pluginId).push(section);
  });
  return byPlugin;
}

export default function PluginsPage({ onReload = reloadPage, pollMs = RESTART_POLL_MS, restartTimeoutMs = RESTART_TIMEOUT_MS }) {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const params = useParams();
  const { pathname } = useLocation();
  // The address « ajouter » is its own route in App (it needs the management right), so it names no parameter.
  const pluginId = params.pluginId || (pathname === `${PLUGINS}/${ADD}` ? ADD : undefined);
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('lg'));
  const { showSuccess } = useToast();
  const manageable = Boolean(user && user.pluginsManageable);
  const adding = pluginId === ADD && manageable;
  const form = useSettingsForm({ groups: [], navigate, staysWithin: PLUGINS });
  const { setExternalDirty } = form;
  const [plugins, setPlugins] = useState(null);
  const [status, setStatus] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [errors, setErrors] = useState({});
  const [dialogId, setDialogId] = useState(null);
  const [dialogError, setDialogError] = useState(null);
  const [bannerError, setBannerError] = useState(null);
  const [restarting, setRestarting] = useState(null);
  const [restartLate, setRestartLate] = useState(false);
  const [searching, setSearching] = useState(false);
  const [scrollToId, setScrollToId] = useState(null);
  const [opened, setOpened] = useState(() => new Set());
  const [dirtyCards, setDirtyCards] = useState({});
  const [refused, setRefused] = useState(null);
  const cardRefs = useRef({});

  // specs/design-system/ui-review-2026-10-19-operations.md rule 39: the list a « Rechercher » asked for must not land on the state an
  // action wrote meanwhile.
  const beginLoad = useLatestRequest();
  const load = useCallback(async () => {
    const current = beginLoad();
    try {
      const [list, st] = await Promise.all([pluginsApi.getPlugins(), manageable ? pluginsApi.getPluginsStatus() : Promise.resolve(null)]);
      if (!current()) return;
      setPlugins(list);
      setStatus(st);
      setLoadError(null);
    } catch (e) {
      if (current()) setLoadError(e.message || 'Impossible de charger les plugins.');
    }
  }, [beginLoad, manageable]);

  useEffect(() => { load(); }, [load]);

  const installed = useMemo(() => (plugins || []).filter((p) => p.state !== 'available'), [plugins]);
  const available = useMemo(() => (plugins || []).filter((p) => p.state === 'available'), [plugins]);
  const sections = sectionsByPlugin(useSlot('settings.integrations'));
  const known = pluginId && !adding && installed.some((p) => p.id === pluginId) ? pluginId : null;
  // From 900 px the first plugin is open when the address names none.
  const selectedId = adding ? null : known || (installed[0] && installed[0].id) || null;
  const dialogPlugin = (plugins || []).find((p) => p.id === dialogId) || null;

  useEffect(() => {
    if (plugins && pluginId && pluginId !== ADD && !known) navigate(PLUGINS, { replace: true });
    if (plugins && user && pluginId === ADD && !manageable) navigate(PLUGINS, { replace: true });
  }, [plugins, user, pluginId, known, manageable, navigate]);

  useEffect(() => {
    if (selectedId && !opened.has(selectedId)) setOpened((prev) => new Set(prev).add(selectedId));
  }, [selectedId, opened]);

  // Rule 13 — after an update the process restarts: wait until it answers with a new start time.
  // When the start time before the update could not be read, the old process may still be the one
  // answering: wait until the server has been seen down, or until the wait was retried (rule 32).
  // Rule 32 — past `restartTimeoutMs` the wait says so and offers to try again.
  useEffect(() => {
    if (!restarting || restartLate) return undefined;
    let stop = false;
    let sawDown = false;
    const since = Date.now();
    const tick = async () => {
      if (stop) return;
      const now = await startTime();
      if (stop) return;
      if (!now) sawDown = true;
      const back = restarting.startedAt
        ? Boolean(now) && now !== restarting.startedAt
        : Boolean(now) && (sawDown || restarting.retried);
      if (back) { onReload(restarting.to); return; }
      if (Date.now() - since > restartTimeoutMs) { setRestartLate(true); return; }
      setTimeout(tick, pollMs);
    };
    const first = setTimeout(tick, pollMs);
    return () => { stop = true; clearTimeout(first); };
  }, [restarting, restartLate, onReload, pollMs, restartTimeoutMs]);

  const handleAction = async (plugin, action, options) => {
    setBusyId(plugin.id);
    setErrors((prev) => ({ ...prev, [plugin.id]: null }));
    const inDialog = dialogId === plugin.id;
    try {
      const startedAt = action === 'update' || action === 'rollback' ? await startTime() : null;
      const result = await run(action, plugin.id, options);
      // Rule 15 — an installed plugin is landed on, whether the install reloads the page or restarts the server.
      const to = action === 'install' ? `${PLUGINS}/${plugin.id}` : undefined;
      if (result && result.restarting) {
        setDialogId(null);
        setRestarting({ startedAt, to });
        return;
      }
      if (result && result.reload) { onReload(to); return; }
      await Promise.all([load(), refresh()]);
      if (action === 'install') navigate(`${PLUGINS}/${plugin.id}`);
      if (action === 'uninstall') {
        if (pluginId === plugin.id) navigate(PLUGINS, { replace: true });
        showSuccess(`${plugin.name} désinstallé. Il reste à ajouter.`, {
          label: 'Voir',
          onClick: () => { setScrollToId(plugin.id); navigate(`${PLUGINS}/${ADD}`); },
        });
      }
    } catch (e) {
      const message = e.message || 'L’action a échoué.';
      // A confirmation the server found stale: show the list as it is now, for the next click.
      if (options && (options.withRequirements || options.withDependents)) load();
      if (inDialog) setDialogError(message);
      else setErrors((prev) => ({ ...prev, [plugin.id]: message }));
    } finally {
      setBusyId(null);
    }
  };

  const updateAll = async () => {
    setBannerError(null);
    setBusyId('*');
    try {
      const startedAt = await startTime();
      const result = await pluginsApi.updateAllPlugins();
      if (result && result.restarting) { setRestarting({ startedAt }); return; }
      if (result && result.reload) { onReload(); return; }
      await Promise.all([load(), refresh()]);
    } catch (e) {
      setBannerError(e.message || 'La mise à jour a échoué.');
    } finally {
      setBusyId(null);
    }
  };

  const searchUpdates = async () => {
    setSearching(true);
    setBannerError(null);
    try {
      await pluginsApi.refreshPlugins();
      await load();
    } catch (e) {
      setBannerError(e.message || 'Le registre n’a pas pu être lu.');
    } finally {
      setSearching(false);
    }
  };

  // A plugin that left the slot (switched off during the session) takes its draft with it: the page is
  // « modified » only by the sections still drawn.
  const liveKeys = [...sections.entries()].flatMap(([id, own]) => own.map(({ key }) => `${id}:${key}`)).join('\n');
  useEffect(() => {
    const live = new Set(liveKeys.split('\n'));
    setDirtyCards((prev) => (Object.keys(prev).every((key) => live.has(key))
      ? prev
      : Object.fromEntries(Object.entries(prev).filter(([key]) => live.has(key)))));
  }, [liveKeys]);
  useEffect(() => {
    setExternalDirty(Object.values(dirtyCards).some(Boolean));
  }, [dirtyCards, setExternalDirty]);

  const handleDirty = useCallback((key) => (dirty) => {
    setDirtyCards((prev) => (Boolean(prev[key]) === dirty ? prev : { ...prev, [key]: dirty }));
  }, []);
  const bindCard = (id) => (key) => ({
    ref: (el) => { cardRefs.current[`${id}:${key}`] = el; },
    onDirtyChange: handleDirty(`${id}:${key}`),
  });

  // Rule 13 — every plugin page with a draft, in the list's order; the first refusal stops the run and opens its page.
  const handleSave = async () => {
    setRefused(null);
    await form.save({
      afterSettings: async () => {
        for (const plugin of installed) {
          for (const { key } of sections.get(plugin.id) || []) {
            const card = cardRefs.current[`${plugin.id}:${key}`];
            if (!card || !dirtyCards[`${plugin.id}:${key}`]) continue;
            try {
              await card.save();
            } catch (err) {
              setRefused(plugin.id);
              if (plugin.id !== selectedId) navigate(`${PLUGINS}/${plugin.id}`);
              throw err;
            }
          }
        }
      },
    });
    load();
  };

  const handleCancel = () => {
    form.cancel();
    setRefused(null);
    Object.values(cardRefs.current).forEach((card) => { if (card && card.reset) card.reset(); });
  };

  // Rule 4 — a plugin with a draft shows the « modifié » dot in place of its state, one whose save was refused the « refusé » one.
  const dotOf = (id) => {
    if (refused === id) return <TabDot color="error" label="refusé" />;
    if (Object.entries(dirtyCards).some(([key, dirty]) => dirty && key.startsWith(`${id}:`))) return <TabDot color="primary" label="modifié" />;
    return null;
  };
  const keywordsOf = (id) => (sections.get(id) || []).flatMap((section) => section.keywords || []);

  const registryConfigured = Boolean(status && status.registry && status.registry.configured);
  const actionsBefore = manageable && registryConfigured && !adding
    ? [{ icon: searching ? <CircularProgress size={18} /> : <SyncIcon />, tooltip: 'Rechercher des mises à jour', onClick: searchUpdates, color: 'info', disabled: searching }]
    : [];

  if (loadError) {
    return (
      <Box>
        <PageActionBar title="Plugins" backTo="/settings" />
        <Box sx={{ p: { xs: 1.5, sm: 3 } }}><ErrorAlert message={loadError} onRetry={load} /></Box>
      </Box>
    );
  }
  if (!plugins) {
    return (
      <Box>
        <PageActionBar title="Plugins" backTo="/settings" />
        <LoadingState />
      </Box>
    );
  }

  const listing = !adding;
  // Phone: the list is one screen and the plugin page another.
  const detailOnly = Boolean(known);

  return (
    <SettingsFormPage
      title={adding ? 'Ajouter un plugin' : 'Plugins'}
      form={form}
      onSave={handleSave}
      onCancel={handleCancel}
      actionsBefore={actionsBefore}
      maxWidth={1240}
      backTo={adding ? PLUGINS : '/settings'}
      onBack={phone && known ? () => navigate(PLUGINS) : undefined}
    >
      {manageable && status && status.banner && (
        <Alert
          severity="info"
          sx={{ mb: 2, flexWrap: 'wrap', alignItems: 'center', '& .MuiAlert-message': { flex: 1 } }}
          action={(
            <Button color="inherit" variant="outlined" onClick={updateAll} disabled={busyId !== null} sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>
              Tout mettre à jour
            </Button>
          )}
        >
          {status.banner}
        </Alert>
      )}
      {bannerError && <Alert severity="warning" role="alert" sx={{ mb: 2 }}>{bannerError}</Alert>}

      {adding && (
        <PluginAvailableList plugins={available} busyId={busyId} errors={errors} onAction={handleAction} scrollToId={scrollToId} />
      )}

      <Box
        hidden={!listing}
        sx={{
          display: listing ? 'grid' : 'none',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: '300px minmax(0, 1fr)' },
          gap: { xs: 2, lg: 3 },
          alignItems: 'start',
        }}
      >
        <Box
          sx={{
            display: { xs: detailOnly ? 'none' : 'block', lg: 'block' },
            minWidth: 0,
            // Spec §6 (amended 2026-12-25): from 1200 px the list scrolls on its own under the action bar.
            position: { lg: 'sticky' },
            top: { lg: 'calc(var(--gf-page-bar-bottom, 64px) + 16px)' },
            maxHeight: { lg: 'calc(100vh - var(--gf-page-bar-bottom, 64px) - 32px)' },
            overflowY: { lg: 'auto' },
          }}
        >
          <PluginList
            plugins={installed}
            selectedId={phone ? known : selectedId}
            dotOf={dotOf}
            keywordsOf={keywordsOf}
            onAdd={manageable ? () => navigate(`${PLUGINS}/${ADD}`) : undefined}
          />
          {status && status.registry && status.registry.label && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>{status.registry.label}</Typography>
          )}
        </Box>
        <Box sx={{ display: { xs: detailOnly ? 'block' : 'none', lg: 'block' }, minWidth: 0 }}>
          {installed.filter((p) => p.id === selectedId || opened.has(p.id)).map((plugin) => (
            <PluginDetail
              key={plugin.id}
              plugin={plugin}
              hidden={plugin.id !== selectedId}
              busy={busyId === plugin.id || busyId === '*'}
              error={errors[plugin.id]}
              bundleFailed={BUNDLE_FAILURES.has(plugin.id)}
              manageable={manageable}
              sections={sections.get(plugin.id) || []}
              bindCard={bindCard(plugin.id)}
              onAction={(action, options) => handleAction(plugin, action, options)}
              onOpenUpdate={() => { setDialogError(null); setDialogId(plugin.id); }}
            />
          ))}
        </Box>
      </Box>

      <PluginUpdateDialog
        open={Boolean(dialogPlugin)}
        plugin={dialogPlugin}
        busy={busyId === dialogId}
        error={dialogError}
        onClose={() => setDialogId(null)}
        onUpdate={() => handleAction(dialogPlugin, 'update')}
      />
      <Backdrop open={Boolean(restarting)} sx={(t) => ({ zIndex: t.zIndex.modal + 1, color: '#fff', flexDirection: 'column', gap: 2 })}>
        {restartLate ? (
          <>
            <Typography variant="sectionHeader" component="p">Le redémarrage est plus long que prévu.</Typography>
            <Button variant="contained" onClick={() => { setRestarting((r) => ({ ...r, retried: true })); setRestartLate(false); }} sx={{ minHeight: 44 }}>Réessayer</Button>
          </>
        ) : (
          <>
            <CircularProgress color="inherit" />
            <Typography variant="sectionHeader" component="p">Redémarrage en cours</Typography>
          </>
        )}
      </Backdrop>
    </SettingsFormPage>
  );
}
