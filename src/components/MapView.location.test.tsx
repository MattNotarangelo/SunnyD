import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ModelParams } from "../types";
import { MapView } from "./MapView";

const fake = vi.hoisted(() => {
  const listeners = new Map<string, Set<(arg?: unknown) => void>>();
  const on = (type: string, fn: () => void) => void listeners.set(type, (listeners.get(type) ?? new Set()).add(fn));
  const map = {
    on,
    once: on,
    off: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
    flyTo: vi.fn(),
    easeTo: vi.fn(),
    isMoving: () => false,
    remove: () => listeners.clear(),
    addControl: () => {},
    getSource: () => undefined,
    addSource: () => {},
    addLayer: () => {},
    isSourceLoaded: () => true,
    getCanvas: () => document.createElement("canvas"),
    getContainer: () => ({ clientWidth: 375, clientHeight: 800 }),
    getCenter: () => ({ lng: fake.centerLng, lat: 0 }),
    /** 10 px per degree, with the centre in the middle of the screen. */
    project: ([lng]: [number, number]) => ({ x: 187 + (lng - fake.centerLng) * 10, y: fake.y }),
    touchZoomRotate: { disableRotation: () => {} },
    keyboard: { disableRotation: () => {} },
  };
  const fake = {
    map,
    /** Screen position of the selected point. */
    y: 300,
    centerLng: 0,
    locateOptions: null as { positionOptions?: PositionOptions } | null,
    fire: (type: string, arg?: unknown) => [...(listeners.get(type) ?? [])].forEach((fn) => fn(arg)),
    /** MapLibre renders the locate button inside this. */
    container: null as HTMLElement | null,
  };
  return fake;
});

vi.mock("maplibre-gl", () => ({
  default: {
    setMaxParallelImageRequests: () => {},
    Map: function ({ container }: { container: HTMLElement }) {
      container.innerHTML = '<button class="maplibregl-ctrl-geolocate"></button>';
      fake.container = container;
      return fake.map;
    },
    NavigationControl: class {},
    GeolocateControl: class { on = fake.map.on; constructor(options: typeof fake.locateOptions) { fake.locateOptions = options; } },
    Marker: class { setLngLat() { return this; } addTo() { return this; } remove() {} },
  },
}));
vi.mock("../model/tileProtocol", () => ({ registerProtocol: () => {}, setModelParams: () => {} }));

const props = { month: 1, modelParams: {} as ModelParams, onMapClick: () => {}, onLocateError: () => {} };
const london = { lat: 51.5, lon: -0.1 };
const lisbon = { lat: 38.7, lon: -9.1 };
const position = { coords: { latitude: 51.507351, longitude: -0.127758 } };
const pressLocate = () => fireEvent.click(fake.container!.querySelector("button")!);

beforeEach(() => {
  Object.assign(fake, { y: 300, centerLng: 0 });
  vi.clearAllMocks();
});
afterEach(cleanup);

it("rounds the locate button's position for both the camera and the point", () => {
  const onMapClick = vi.fn();
  render(<MapView {...props} onMapClick={onMapClick} />);
  pressLocate();
  act(() => fake.fire("geolocate", position));
  expect(onMapClick).toHaveBeenCalledWith({ lat: 51.51, lon: -0.13 });
  expect(fake.map.flyTo).toHaveBeenCalledWith({ center: [-0.13, 51.51], zoom: 5 });
});

it("replaces the place that was open when locate was pressed, but not one chosen since", () => {
  const onMapClick = vi.fn();
  const { rerender } = render(<MapView {...props} onMapClick={onMapClick} selected={london} />);
  pressLocate();
  act(() => fake.fire("geolocate", position));
  expect(onMapClick).toHaveBeenCalledTimes(1);

  pressLocate();
  rerender(<MapView {...props} onMapClick={onMapClick} selected={lisbon} />);
  act(() => fake.fire("geolocate", position));
  expect(onMapClick).toHaveBeenCalledTimes(1);
  expect(fake.map.flyTo).toHaveBeenCalledTimes(1);
});

it("reveals a new point and one the sheet grows over, but not one panned away from", () => {
  fake.y = 700;
  const { rerender } = render(<MapView {...props} selected={london} bottomInset={400} />);
  act(() => fake.fire("style.load"));
  expect(fake.map.easeTo).toHaveBeenCalledTimes(1);

  fake.y = 300;
  rerender(<MapView {...props} selected={london} bottomInset={600} />);
  expect(fake.map.easeTo).toHaveBeenCalledTimes(2);

  // Panned away: neither shrinking nor growing the sheet pulls the map back
  fake.y = -500;
  rerender(<MapView {...props} selected={london} bottomInset={300} />);
  rerender(<MapView {...props} selected={london} bottomInset={500} />);
  expect(fake.map.easeTo).toHaveBeenCalledTimes(2);

  rerender(<MapView {...props} selected={lisbon} bottomInset={500} />);
  expect(fake.map.easeTo).toHaveBeenCalledTimes(3);
});

it("drops a pending location once another place was chosen, even if it is closed again", () => {
  const onMapClick = vi.fn();
  const onLocateError = vi.fn();
  const all = { ...props, onMapClick, onLocateError };
  const { rerender } = render(<MapView {...all} />);
  pressLocate();
  rerender(<MapView {...all} selected={lisbon} />);
  rerender(<MapView {...all} selected={null} />);
  act(() => fake.fire("geolocate", position));
  act(() => fake.fire("error", { code: 3 }));
  expect(onMapClick).not.toHaveBeenCalled();
  expect(onLocateError).not.toHaveBeenCalled();
});

it("still explains that location is blocked after another place was chosen", () => {
  const onLocateError = vi.fn();
  const { rerender } = render(<MapView {...props} onLocateError={onLocateError} />);
  pressLocate();
  rerender(<MapView {...props} onLocateError={onLocateError} selected={lisbon} />);
  act(() => fake.fire("error", { code: 1 }));
  expect(onLocateError).toHaveBeenCalledWith(expect.stringMatching(/blocked/));
});

it("limits how long the locate button waits", () => {
  render(<MapView {...props} />);
  expect(fake.locateOptions?.positionOptions?.timeout).toBe(15_000);
});

it.each([
  ["leaves the map alone after panning sideways", 40, london, 0],
  ["moves for a point visible across the date line", 175, { lat: 0, lon: -175 }, 1],
])("%s when the sheet grows", (_, centerLng, selected, moves) => {
  fake.centerLng = centerLng;
  const { rerender } = render(<MapView {...props} selected={selected} bottomInset={300} />);
  act(() => fake.fire("style.load"));
  rerender(<MapView {...props} selected={selected} bottomInset={600} />);
  expect(fake.map.easeTo).toHaveBeenCalledTimes(moves);
});
