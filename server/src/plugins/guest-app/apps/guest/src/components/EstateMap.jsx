/**
 * EstateMap — the satellite map of « Le domaine » (specs/guest-app/guest-app-estate-map.md rules 3-7, 10, 11, 12b). One imperative
 * MapLibre map: IGN orthophotos, relief above zoom 13, one button per card. Used by the guest app and by the Studio: it knows
 * neither the session nor the router.
 *
 * Props: `cards` (the payload of `/estate`; `published: false` marks a draft), `center` ({ lat, lng }, the establishment),
 * `selectedId`, `onSelect(card)`, `intro` (descend from the globe when the map is built), `onIntroStart()`, `onIntroEnd()`,
 * `draggable`, `onMove(id, { lat, lng })`, `onMapClick({ lat, lng })`, `showDrafts`,
 * `pageGestures` ({ touch, wheel }, the hints shown when one finger or a bare wheel scrolls the page instead of the map; read when the map is built), `onLocateError()`, `onFail()` (the map could
 * not be created). `ref`: `{ flyTo(card, { padding }), overview(), camera(), pointAt(clientX, clientY), locate(), skipIntro() }`.
 */
import {
  forwardRef, useEffect, useImperativeHandle, useRef,
} from 'react';
import { Map as MapLibre, Marker, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../estateMap.css';
import { useT } from '../i18n';
import { DEFAULT_VIEW, overviewCamera, thumbOf } from '../utils/estateView';

// The app's CSP allows same-origin workers only: the worker is a file of the build, never a blob.
setWorkerUrl(workerUrl);

const IMAGERY = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
const RELIEF = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const NO_PADDING = Object.freeze({ top: 0, bottom: 0, left: 0, right: 0 });

const STYLE = {
  version: 8,
  projection: { type: 'globe' },
  sky: {
    'sky-color': '#8db7dc',
    'horizon-color': '#dfe9ef',
    'fog-color': '#dfe6e4',
    'fog-ground-blend': 0.75,
    'horizon-fog-blend': 0.6,
    'sky-horizon-blend': 0.7,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 6, 0.8, 9, 0],
  },
  sources: {
    imagery: { type: 'raster', tiles: [IMAGERY], tileSize: 256, maxzoom: 19 },
    relief: { type: 'raster-dem', tiles: [RELIEF], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
  },
  layers: [
    { id: 'space', type: 'background', paint: { 'background-color': '#0b1a2b' } },
    { id: 'imagery', type: 'raster', source: 'imagery', paint: { 'raster-fade-duration': 150 } },
  ],
};

const reducedMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const isDraft = (card) => card.published === false || card.published === 0;
const placed = (card) => Number.isFinite(card.lat) && Number.isFinite(card.lng);

/** A title that would cover another title or point is hidden at this zoom (rule 6). */
function hideCrowdedTitles(pins) {
  const all = [...pins.values()].map((pin) => pin.el);
  const kept = [];
  all.forEach((el) => {
    el.classList.remove('untitled');
    const box = el.lastChild.getBoundingClientRect();
    const hits = (other, inset) => box.left < other.right - inset && box.right > other.left + inset && box.top < other.bottom - inset && box.bottom > other.top + inset;
    const hidden = kept.some((other) => hits(other, 0)) || all.some((other) => other !== el && hits(other.firstChild.getBoundingClientRect(), 6));
    el.classList.toggle('untitled', hidden);
    if (!hidden) kept.push(box);
  });
}

const EstateMap = forwardRef(function EstateMap(props, ref) {
  const t = useT();
  const box = useRef(null);
  const inner = useRef({ map: null, pins: new Map(), me: null, diving: false });
  const latest = useRef(props);
  latest.current = props;

  const shownCards = () => latest.current.cards.filter((card) => placed(card) && (latest.current.showDrafts || !isDraft(card)));

  const overviewOptions = () => {
    const cards = shownCards();
    const points = cards.length ? cards : [latest.current.center];
    const size = { width: box.current.clientWidth || 360, height: box.current.clientHeight || 640 };
    return { ...overviewCamera(points, size), padding: NO_PADDING };
  };

  const go = (options, duration) => {
    const { map } = inner.current;
    if (!map) return;
    if (reducedMotion()) map.jumpTo(options);
    else map.flyTo({ ...options, duration, curve: 1.35, essential: true });
  };

  const endIntro = () => {
    if (!inner.current.diving) return;
    inner.current.diving = false;
    box.current.classList.remove('diving');
    if (latest.current.onIntroEnd) latest.current.onIntroEnd();
  };

  const stopIntro = () => {
    if (!inner.current.diving) return;
    endIntro();
    inner.current.map.stop();
  };

  const drawPins = () => {
    const { map, pins } = inner.current;
    if (!map) return;
    const { selectedId, draggable } = latest.current;
    const cards = shownCards();
    const ids = new Set(cards.map((card) => card.id));
    pins.forEach((pin, id) => {
      if (!ids.has(id)) { pin.marker.remove(); pins.delete(id); }
    });
    cards.forEach((card) => {
      let pin = pins.get(card.id);
      if (!pin) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'est-pin';
        el.append(document.createElement('i'), document.createElement('b'));
        el.dataset.estateCard = card.id;
        el.addEventListener('click', (event) => {
          // The click must not reach the map underneath (Studio: placing a point).
          event.stopPropagation();
          latest.current.onSelect?.(latest.current.cards.find((c) => c.id === card.id));
        });
        const marker = new Marker({ element: el, draggable: Boolean(draggable), opacityWhenCovered: '1' }).setLngLat([card.lng, card.lat]).addTo(map);
        marker.on('dragend', () => {
          const at = marker.getLngLat();
          latest.current.onMove?.(card.id, { lat: at.lat, lng: at.lng });
        });
        pin = { el, marker };
        pins.set(card.id, pin);
      }
      pin.marker.setLngLat([card.lng, card.lat]);
      pin.marker.setDraggable(Boolean(draggable));
      const { el } = pin;
      el.classList.toggle('on', card.id === selectedId);
      el.classList.toggle('locked', Boolean(card.locked));
      el.classList.toggle('draft', isDraft(card));
      const photo = thumbOf(card.cover);
      el.firstChild.style.backgroundImage = photo ? `url("${encodeURI(photo)}")` : '';
      el.lastChild.textContent = card.title;
      // Set after `addTo`: MapLibre names its markers itself.
      el.setAttribute('aria-label', card.locked ? t('estate.lockedPin', { title: card.title }) : card.title);
    });
    hideCrowdedTitles(pins);
  };

  const dive = () => {
    const { map } = inner.current;
    const { center } = latest.current;
    inner.current.diving = true;
    box.current.classList.add('diving');
    latest.current.onIntroStart?.();
    map.easeTo({ center: [center.lng, center.lat - 1], zoom: 1.9, duration: 1100, essential: true });
    map.once('moveend', () => {
      if (!inner.current.diving) return;
      map.flyTo({ ...overviewOptions(), duration: 5200, curve: 1.42, essential: true });
      map.once('moveend', endIntro);
    });
  };

  useEffect(() => {
    const { center, intro, pageGestures } = latest.current;
    const descend = Boolean(intro) && !reducedMotion();
    let map;
    try {
      map = new MapLibre({
        container: box.current,
        style: STYLE,
        attributionControl: false,
        ...(pageGestures ? {
          cooperativeGestures: true,
          locale: {
            'CooperativeGesturesHandler.MobileHelpText': pageGestures.touch,
            'CooperativeGesturesHandler.MacHelpText': pageGestures.wheel,
            'CooperativeGesturesHandler.WindowsHelpText': pageGestures.wheel,
          },
        } : {}),
        maxPitch: 75,
        maxZoom: 20,
        center: [center.lng, descend ? 25 : center.lat],
        zoom: descend ? 1.1 : 16,
      });
    } catch (error) {
      console.error(error);
      latest.current.onFail?.();
      return undefined;
    }
    const state = inner.current;
    state.map = map;
    // No point shows on the globe before the descent reaches them.
    if (descend) box.current.classList.add('diving');
    // A refused tile leaves the lower-zoom picture in place.
    map.on('error', () => {});
    if (!descend) map.jumpTo(overviewOptions());
    let relief = false;
    const followRelief = () => {
      const wanted = map.getZoom() > 13;
      if (wanted === relief) return;
      relief = wanted;
      map.setTerrain(wanted ? { source: 'relief', exaggeration: 1.25 } : null);
    };
    map.once('load', () => {
      followRelief();
      map.on('zoom', followRelief);
      if (descend) dive();
    });
    map.on('moveend', () => hideCrowdedTitles(state.pins));
    map.on('click', (event) => latest.current.onMapClick?.({ lat: event.lngLat.lat, lng: event.lngLat.lng }));
    // A gesture during the descent takes over from it.
    ['mousedown', 'touchstart', 'wheel'].forEach((type) => map.on(type, stopIntro));
    drawPins();
    return () => {
      state.diving = false;
      state.pins.forEach((pin) => pin.marker.remove());
      state.pins.clear();
      state.me = null;
      state.map = null;
      map.remove();
    };
    // The map is built once; the cards and the selection reach it through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { drawPins(); }, [props.cards, props.selectedId, props.showDrafts, props.draggable, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    flyTo: (card, { padding } = {}) => {
      stopIntro();
      const view = { ...DEFAULT_VIEW, ...card.view };
      go({
        center: [card.lng, card.lat], zoom: view.zoom, bearing: view.bearing, pitch: view.pitch, padding: { ...NO_PADDING, ...padding },
      }, 2000);
    },
    overview: () => {
      stopIntro();
      if (inner.current.map) go(overviewOptions(), 1600);
    },
    camera: () => {
      const { map } = inner.current;
      return map ? { zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() } : null;
    },
    // The point of the ground under a viewport position (terrain and tilt included), null outside the map.
    pointAt: (x, y) => {
      const { map } = inner.current;
      if (!map) return null;
      const rect = box.current.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
      const at = map.unproject([x - rect.left, y - rect.top]);
      return { lat: at.lat, lng: at.lng };
    },
    // Rule 10 — the position stays on the device.
    locate: () => {
      stopIntro();
      if (!navigator.geolocation) { latest.current.onLocateError?.(); return; }
      navigator.geolocation.getCurrentPosition((position) => {
        const { map } = inner.current;
        if (!map) return;
        const at = [position.coords.longitude, position.coords.latitude];
        if (inner.current.me) inner.current.me.setLngLat(at);
        else {
          const el = document.createElement('div');
          el.className = 'est-me';
          inner.current.me = new Marker({ element: el, opacityWhenCovered: '1' }).setLngLat(at).addTo(map);
        }
        go({ center: at, zoom: Math.max(map.getZoom(), 17), padding: NO_PADDING }, 1600);
      }, () => latest.current.onLocateError?.(), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
    },
    skipIntro: () => {
      if (!inner.current.diving) return;
      stopIntro();
      inner.current.map.jumpTo(overviewOptions());
    },
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="est-mapbox">
      <div className="est-map" ref={box} role="region" aria-label={t('estate.mapLabel')} />
      <span className="est-attrib">© IGN</span>
    </div>
  );
});

export default EstateMap;
