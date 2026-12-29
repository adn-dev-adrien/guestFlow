// A stand-in for MapLibre (jsdom has no WebGL): it records the camera calls and puts the markers' elements in the map's container.
import { vi } from 'vitest';

export const state = { maps: [], markers: [] };

export class Map {
  constructor(options) {
    this.options = options;
    this.handlers = {};
    this.onceHandlers = {};
    this.zoom = options.zoom;
    ['jumpTo', 'flyTo', 'easeTo'].forEach((name) => { this[name] = vi.fn((camera) => { this.zoom = camera.zoom ?? this.zoom; }); });
    this.stop = vi.fn();
    this.remove = vi.fn();
    this.setTerrain = vi.fn();
    state.maps.push(this);
  }

  on(type, fn) { (this.handlers[type] ||= []).push(fn); }

  once(type, fn) { (this.onceHandlers[type] ||= []).push(fn); }

  fire(type, event = {}) {
    const once = this.onceHandlers[type] || [];
    this.onceHandlers[type] = [];
    [...once, ...(this.handlers[type] || [])].forEach((fn) => fn(event));
  }

  getZoom() { return this.zoom; }

  getBearing() { return 12; }

  getPitch() { return 34; }

  unproject([x, y]) { return { lng: x, lat: y }; }
}

export class Marker {
  constructor(options) {
    this.options = options;
    this.handlers = {};
    this.draggable = options.draggable;
    state.markers.push(this);
  }

  setLngLat(at) { this.at = at; return this; }

  getLngLat() { return { lng: this.at[0], lat: this.at[1] }; }

  setDraggable(value) { this.draggable = value; }

  addTo(map) { map.options.container.append(this.options.element); return this; }

  on(type, fn) { this.handlers[type] = fn; }

  remove() { this.options.element.remove(); }
}

export const setWorkerUrl = vi.fn();
