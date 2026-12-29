/**
 * The camera and point helpers of « Le domaine » (specs/guest-app/guest-app-estate-map.md rules 5, 7). Pure.
 */

export const OVERVIEW_PITCH = 42;
export const DEFAULT_VIEW = Object.freeze({ zoom: 18.4, bearing: 0, pitch: 56 });
const MAX_ZOOM = 17.25;
const MIN_ZOOM = 10;
// Room kept around the outermost points: pins and titles, the buttons at the top.
const PAD = { x: 44, top: 90, bottom: 70 };

const rad = (deg) => (deg * Math.PI) / 180;
const toWorld = ({ lat, lng }) => [(lng + 180) / 360, (1 - Math.asinh(Math.tan(rad(lat))) / Math.PI) / 2];
const toLngLat = (x, y) => [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];

/** The picture of a media view at pin size. */
export const thumbOf = (image) => (image && ((image.sizes && image.sizes['400']) || image.url)) || null;

/**
 * The view that frames `points` ({ lat, lng }) in a `width` × `height` screen: the points' long axis along the screen's long side,
 * tilted, at the closest zoom where every one of them is inside (flat-ground perspective of MapLibre's camera).
 */
export function overviewCamera(points, { width, height }) {
  const world = points.map(toWorld);
  const mean = [0, 1].map((i) => world.reduce((sum, p) => sum + p[i], 0) / world.length);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  world.forEach(([x, y]) => {
    sxx += (x - mean[0]) ** 2;
    syy += (y - mean[1]) ** 2;
    sxy += (x - mean[0]) * (y - mean[1]);
  });
  let bearing = 0;
  if (sxx + syy > 1e-16) {
    bearing = (Math.atan2(2 * sxy, sxx - syy) * 90) / Math.PI - (height >= width ? 90 : 0);
    while (bearing > 90) bearing -= 180;
    while (bearing <= -90) bearing += 180;
  }
  const cos = Math.cos(rad(bearing));
  const sin = Math.sin(rad(bearing));
  const uv = world.map(([x, y]) => [x * cos + y * sin, y * cos - x * sin]);
  const [um, vm] = [0, 1].map((i) => (Math.min(...uv.map((p) => p[i])) + Math.max(...uv.map((p) => p[i]))) / 2);
  const pitchSin = Math.sin(rad(OVERVIEW_PITCH));
  const pitchCos = Math.cos(rad(OVERVIEW_PITCH));
  const distance = 1.5 * height;
  const fits = (zoom) => {
    const scale = 512 * 2 ** zoom;
    return uv.every(([u, v]) => {
      const down = (v - vm) * scale;
      const depth = distance - down * pitchSin;
      if (depth <= 0) return false;
      const x = ((u - um) * scale * distance) / depth;
      const y = (down * pitchCos * distance) / depth;
      return Math.abs(x) <= width / 2 - PAD.x && y >= PAD.top - height / 2 && y <= height / 2 - PAD.bottom;
    });
  };
  let low = MIN_ZOOM;
  let high = MAX_ZOOM;
  if (fits(high)) low = high;
  else {
    for (let i = 0; i < 20; i += 1) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid; else high = mid;
    }
  }
  return {
    center: toLngLat(um * cos - vm * sin, um * sin + vm * cos), zoom: low, bearing, pitch: OVERVIEW_PITCH,
  };
}

/** MapLibre 6 draws with WebGL 2 only. */
export function hasWebGL() {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'));
  } catch {
    return false;
  }
}
