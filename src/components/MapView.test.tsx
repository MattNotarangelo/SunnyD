import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { MapView } from './MapView.tsx';
import type { ModelParams } from '../types.ts';

type Handler = (arg?: unknown) => void;

const fake = vi.hoisted(() => {
  class Emitter {
    handlers: Record<string, ((arg?: unknown) => void)[]> = {};
    on(type: string, fn: (arg?: unknown) => void) { (this.handlers[type] ??= []).push(fn); }
    fire(type: string, arg?: unknown) { this.handlers[type]?.forEach((fn) => fn(arg)); }
  }
  const state = { map: null as unknown as FakeMap, geolocate: null as unknown as Emitter, marker: null as [number, number] | null };
  class FakeMap extends Emitter {
    canvas = document.createElement('canvas');
    touchZoomRotate = { disableRotation() {} };
    keyboard = { disableRotation() {} };
    sources = new Map<string, { tiles: string[] }>();
    jumpTo = vi.fn();
    flyTo = vi.fn();
    layers: string[];
    constructor(options: { style: { layers: { id: string }[] } }) {
      super();
      this.layers = options.style.layers.map((l) => l.id);
      state.map = this;
    }
    addControl() {}
    getCanvas() { return this.canvas; }
    getSource(id: string) { return this.sources.get(id); }
    addSource(id: string, source: { tiles: string[] }) { this.sources.set(id, source); }
    removeSource(id: string) { this.sources.delete(id); }
    addLayer(layer: { id: string }, before: string) { this.layers.splice(this.layers.indexOf(before), 0, layer.id); }
    removeLayer(id: string) { this.layers = this.layers.filter((l) => l !== id); }
    // Basemap tiles still downloading
    isStyleLoaded() { return false; }
    sunLoaded = true;
    isSourceLoaded() { return this.sunLoaded; }
    remove() {}
  }
  class Marker {
    setLngLat(at: [number, number]) { state.marker = at; return this; }
    addTo() { return this; }
    remove() { state.marker = null; }
  }
  class GeolocateControl extends Emitter {
    constructor() { super(); state.geolocate = this; }
  }
  return { state, FakeMap, Marker, GeolocateControl };
});

vi.mock('maplibre-gl', () => ({
  addProtocol: () => {},
  default: {
    Map: fake.FakeMap,
    Marker: fake.Marker,
    GeolocateControl: fake.GeolocateControl,
    NavigationControl: class {},
    setMaxParallelImageRequests: () => {},
  },
}));

const params = {} as ModelParams;
const { state } = fake;
const fire = (type: string) => act(() => state.map.fire(type));
const tiles = () => state.map.sources.get('sunnyd-source')?.tiles[0];

beforeEach(() => {
  vi.useFakeTimers();
  state.marker = null;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('MapView', () => {
  const props = { modelParams: params, onMapClick: () => {}, onLocateError: () => {} };

  it('draws and updates the sun layer without waiting for basemap tiles', () => {
    const { rerender } = render(<MapView {...props} month={1} />);
    fire('style.load');
    expect(tiles()).toContain('month=1');

    rerender(<MapView {...props} month={7} />);
    act(() => { vi.advanceTimersByTime(80); });

    expect(tiles()).toContain('month=7');
  });

  it('keeps country outlines above the sun layer when the month changes', () => {
    const { rerender } = render(<MapView {...props} month={1} />);
    fire('style.load');
    rerender(<MapView {...props} month={7} />);
    act(() => { vi.advanceTimersByTime(80); });

    expect(state.map.layers).toEqual(['osm', 'sunnyd-layer', 'country-outlines', 'disputed-outlines', 'coastlines', 'coastlines-far']);
  });

  it('shows the basemap alone until a month has loaded', () => {
    const { rerender } = render(<MapView {...props} month={null} />);
    fire('style.load');
    expect(tiles()).toBeUndefined();

    rerender(<MapView {...props} month={3} />);
    act(() => { vi.advanceTimersByTime(80); });

    expect(tiles()).toContain('month=3');
  });

  it('shows a place chosen while the WebGL context was lost', () => {
    const oslo = { lat: 59.9, lon: 10.7 };
    const paris = { lat: 48.85, lon: 2.35 };
    const { rerender } = render(<MapView {...props} month={1} selected={oslo} />);
    fire('style.load');
    expect(state.marker).toEqual([10.7, 59.9]);

    fire('webglcontextlost');
    rerender(<MapView {...props} month={1} selected={paris} focus={{ ...paris, zoom: 5 }} />);
    fire('style.load');

    expect(state.marker).toEqual([2.35, 48.85]);
    expect(state.map.jumpTo).toHaveBeenCalledWith({ center: [2.35, 48.85], zoom: 5 });
  });

  it.each([[true, false], [false, true]])('after a move, with the sun layer loaded = %s, redraws = %s', (loaded, redraws) => {
    render(<MapView {...props} month={1} />);
    fire('style.load');
    act(() => { vi.advanceTimersByTime(80); });
    const before = tiles();
    state.map.sunLoaded = loaded;

    fire('moveend');
    act(() => { vi.advanceTimersByTime(1500); });

    expect(tiles() !== before).toBe(redraws);
  });

  it('gives up on a lost WebGL context only if it is not restored', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ErrorBoundary fallback="No map"><MapView {...props} month={1} /></ErrorBoundary>);
    fire('style.load');

    fire('webglcontextlost');
    act(() => { vi.advanceTimersByTime(3000); });
    fire('style.load');
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.queryByText('No map')).toBeNull();

    fire('webglcontextlost');
    act(() => { vi.advanceTimersByTime(8000); });
    expect(screen.getByText('No map')).toBeTruthy();
    vi.restoreAllMocks();
  });

  it.each([[1, /wasn’t allowed/], [2, /Couldn’t find/], [3, /Couldn’t find/]])('explains location error %i', (code, message) => {
    const onLocateError = vi.fn<Handler>();
    render(<MapView {...props} month={1} onLocateError={onLocateError} />);

    act(() => state.geolocate.fire('error', { code }));

    expect(onLocateError).toHaveBeenCalledWith(expect.stringMatching(message));
  });
});
