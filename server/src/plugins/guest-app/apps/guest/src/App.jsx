/**
 * « Mon séjour » — the guest app (specs/guest-app/guest-app.md). The `.app` root carries the register's tokens
 * (`theme.js`) and the layout classes (rule 51); the routes are the screens of §6.6.
 */
import { Suspense, useEffect, useMemo } from 'react';
import { warmWorker } from './services/api';
import { whenIdle } from './services/warmBooklet';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { cssVars, muiTheme } from './theme';
import en from './i18n/en.json';
import { LangContext, useT } from './i18n';
import { SessionProvider, useModules, useSession } from './hooks/useSession';
import { CartProvider } from './hooks/useCart';
import { useLayout } from './hooks/useLayout';
import { InAppHistory } from './hooks/useInAppHistory';
import { ToastProvider } from './components/Toast';
import AppShell from './components/AppShell';
import HomePage from './pages/HomePage';
import BookletScreen from './pages/BookletPages';
import ShopPage from './pages/ShopPage';
import CartPage from './pages/CartPage';
import BedPlanPage from './pages/BedPlanPage';
import PartyPage from './pages/PartyPage';
import BathPlanPage from './pages/BathPlanPage';
import { OrderPage } from './pages/OrdersPages';
import NotePage from './pages/NotePage';
import LookupPage from './pages/LookupPage';
import SoliomapPage from './pages/SoliomapPage';
import HomeAutomationPage from './pages/HomeAutomationPage';
import EvChargingPage from './pages/EvChargingPage';
import HeatingRoomPage from './pages/HeatingRoomPage';
import EntryPage from './pages/EntryPage';
import SessionOrdersPage from './pages/SessionOrdersPage';
import { FailedScreen, UnavailableScreen, UnknownCodeScreen } from './pages/GateScreens';

import ChunkBoundary from './components/ChunkBoundary';
import { estatePageChunk, placesPageChunk } from './chunks';

/** Rule 11bis — a screen of a module the lodging does not show is not reachable: home instead. */
function Guard({ module, children }) {
  const { has } = useModules();
  return has(module) ? children : <Navigate to="/" replace />;
}

function PlacesRoute() {
  const t = useT();
  return (
    <ChunkBoundary chunk={placesPageChunk} title={t('places.title')} back="/">
      {(Page) => <Suspense fallback={null}><Page /></Suspense>}
    </ChunkBoundary>
  );
}

function EstateRoute() {
  const t = useT();
  return (
    <ChunkBoundary chunk={estatePageChunk} title={t('estate.title')} back="/">
      {(Page) => <Suspense fallback={null}><Page /></Suspense>}
    </ChunkBoundary>
  );
}

function Screens() {
  const session = useSession();
  const { pathname } = useLocation();
  if (pathname.startsWith('/s/')) return <Routes><Route path="/s/:token" element={<EntryPage kind="stay" />} /></Routes>;
  if (pathname.startsWith('/a/')) return <Routes><Route path="/a/:code" element={<EntryPage key="code" kind="code" />} /></Routes>;
  if (pathname.startsWith('/b/')) return <Routes><Route path="/b/:token" element={<EntryPage kind="session" />} /></Routes>;
  if (pathname.startsWith('/l/')) return <Routes><Route path="/l/:code" element={<EntryPage kind="lodging" />} /></Routes>;
  if (pathname.startsWith('/d/')) return <Routes><Route path="/d/:token" element={<EntryPage kind="demo" />} /></Routes>;
  if (pathname === '/retrouver' && session.status !== 'inactive') return <LookupPage />;
  if (session.status === 'loading' && !session.me) return <EntryPage kind="none" />;
  if (session.status === 'inactive') return <UnavailableScreen error={session.error} />;
  if (session.status === 'unknown') return <UnknownCodeScreen link={session.unknownLink === 'stay'} />;
  if (!session.me) return <FailedScreen error={session.error} onRetry={session.reload} />;
  // specs/guest-app/guest-app-bath-session-access.md — « Mon bain »: a session opened from an outside booking's link has its own home, and only the screens of its modules.
  if (session.me.kind === 'session') {
    return (
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/livret" element={<Guard module="booklet"><BookletScreen /></Guard>} />
        <Route path="/livret/:slug" element={<Guard module="booklet"><BookletScreen /></Guard>} />
        <Route path="/boutique" element={<Guard module="shop"><ShopPage /></Guard>} />
        <Route path="/panier" element={<Guard module="shop"><CartPage /></Guard>} />
        <Route path="/commandes" element={<Guard module="orders"><SessionOrdersPage /></Guard>} />
        <Route path="/commandes/:id" element={<OrderPage />} />
        <Route path="/commande/:id" element={<OrderPage />} />
        <Route path="/domaine" element={<Guard module="estate"><EstateRoute /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/livret" element={<Guard module="booklet"><BookletScreen /></Guard>} />
      <Route path="/livret/:slug" element={<Guard module="booklet"><BookletScreen /></Guard>} />
      <Route path="/boutique" element={<Guard module="shop"><ShopPage /></Guard>} />
      <Route path="/boutique/bain" element={<Guard module="shop"><BathPlanPage /></Guard>} />
      <Route path="/boutique/bain/:id" element={<Guard module="shop"><BathPlanPage /></Guard>} />
      <Route path="/bain/programmer/:id" element={<Guard module="shop"><BathPlanPage /></Guard>} />
      <Route path="/panier" element={<Guard module="shop"><CartPage /></Guard>} />
      <Route path="/couchages" element={<BedPlanPage />} />
      <Route path="/voyageurs" element={<PartyPage />} />
      <Route path="/commandes" element={<Guard module="orders"><NotePage /></Guard>} />
      <Route path="/commandes/:id" element={<OrderPage />} />
      <Route path="/commande/:id" element={<OrderPage />} />
      <Route path="/activites" element={<Guard module="soliomap"><SoliomapPage /></Guard>} />
      <Route path="/pratique" element={<Guard module="places"><PlacesRoute /></Guard>} />
      <Route path="/domaine" element={<Guard module="estate"><EstateRoute /></Guard>} />
      <Route path="/recharge" element={<Guard module="evCharging"><EvChargingPage /></Guard>} />
      <Route path="/domotique" element={<Guard module="home"><HomeAutomationPage /></Guard>} />
      <Route path="/domotique/:roomId" element={<Guard module="home"><HeatingRoomPage /></Guard>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function Root() {
  const session = useSession();
  const layout = useLayout();
  const register = session.night ? 'night' : 'day';
  const theme = useMemo(() => muiTheme(register), [register]);
  const vars = useMemo(() => cssVars(register), [register]);
  const { pathname } = useLocation();
  const bare = !session.me || pathname.startsWith('/s/') || pathname.startsWith('/a/') || pathname.startsWith('/l/') || pathname.startsWith('/d/') || pathname.startsWith('/b/') || pathname === '/retrouver';

  useEffect(() => { document.documentElement.lang = session.lang; }, [session.lang]);
  // Rule 18 — a session is « Mon bain », never « Mon séjour »: the tab reads the brand of the session (the same word in both languages).
  const inSession = Boolean(session.me && session.me.kind === 'session');
  useEffect(() => { if (inSession) document.title = en['session.brand']; }, [inSession]);
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', vars['--paper']);
  }, [vars]);

  // Rule 9 — the page and its map are fetched at idle once the lodging shows « Pratique », so they are in hand when the network is not.
  const { has } = useModules();
  const placesShown = Boolean(session.me) && has('places');
  useEffect(() => {
    if (!placesShown) return undefined;
    return whenIdle(() => {
      placesPageChunk.preload().then((page) => page && page.preloadMap && page.preloadMap());
      // The list itself, so the worker holds it too (rule 117): the chunk alone leaves « Pratique » empty offline.
      warmWorker(['/places']);
    });
  }, [placesShown]);

  // specs/guest-app/guest-app-estate-map.md rule 12 — the cards are kept for offline once the lodging shows « Le domaine »; the map is not preloaded.
  const estateShown = Boolean(session.me) && has('estate');
  useEffect(() => {
    if (!estateShown) return undefined;
    return whenIdle(() => {
      estatePageChunk.preload();
      warmWorker(['/estate']);
    });
  }, [estateShown]);

  const demo = Boolean(session.me && session.me.demo && !bare);
  const cls = ['app', session.night ? 'night' : '', layout.wide ? 'wide' : '', layout.desk ? 'desk' : '', demo ? 'demo' : ''].filter(Boolean).join(' ');
  return (
    <LangContext.Provider value={session.lang}>
      <ThemeProvider theme={theme}>
        <div className={cls} style={vars} lang={session.lang}>
          <ToastProvider>
            <InAppHistory />
            {bare ? <div className="shell bare"><main className="main"><Screens /></main></div> : (
              <AppShell layout={layout} appName={session.me && session.me.appName}>
                <Screens key={session.epoch} />
              </AppShell>
            )}
          </ToastProvider>
        </div>
      </ThemeProvider>
    </LangContext.Provider>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <CartProvider>
        <Root />
      </CartProvider>
    </SessionProvider>
  );
}
