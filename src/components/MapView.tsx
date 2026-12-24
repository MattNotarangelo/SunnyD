import maplibregl from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelParams } from "../types";
import { LOCATE_TIMEOUT_MS, approximatePosition, locateErrorMessage } from "../model/location";
import { registerProtocol, setModelParams } from "../model/tileProtocol";

const SOURCE_ID = "sunnyd-source";
const LAYER_ID = "sunnyd-layer";
const OUTLINES_ID = "country-outlines";

/** After the map settles, how long the sun layer gets before it is requested again. */
const REDRAW_MS = 1500;
/** How long the browser gets to restore a lost WebGL context while the page is visible. */
const CONTEXT_RESTORE_SECONDS = 8;

let protocolRegistered = false;

interface ClickInfo {
  lat: number;
  lon: number;
}

export interface FocusTarget {
  lat: number;
  lon: number;
  zoom: number;
}

interface Props {
  /** Null until a month has loaded: the basemap shows without the sun layer. */
  month: number | null;
  modelParams: ModelParams;
  onMapClick: (info: ClickInfo) => void;
  onLocateError: (message: string) => void;
  focus?: FocusTarget | null;
  /** Selected point, shown with a marker. */
  selected?: ClickInfo | null;
  /** Pixels of map covered by a bottom sheet; the selected point is kept above it. */
  bottomInset?: number;
}

/** Space reserved for the floating controls along the top edge on small screens. */
const TOP_CHROME_PX = 120;

export function MapView({ month, modelParams, onMapClick, onLocateError, focus, selected = null, bottomInset = 0 }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const versionRef = useRef(0);
  const monthRef = useRef(month);
  const paramsRef = useRef(modelParams);
  const onMapClickRef = useRef(onMapClick);
  /** A place was chosen after the locate button was pressed: that choice wins. */
  const chosenSinceLocateRef = useRef(false);
  // What the reveal effect last checked
  const revealedRef = useRef<{ point: ClickInfo | null; inset: number }>({ point: null, inset: 0 });
  const onLocateErrorRef = useRef(onLocateError);
  const focusRef = useRef<FocusTarget | null>(focus ?? null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [contextGone, setContextGone] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);

  useEffect(() => {
    monthRef.current = month;
  }, [month]);

  useEffect(() => {
    paramsRef.current = modelParams;
  }, [modelParams]);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    if (selected) chosenSinceLocateRef.current = true;
  }, [selected]);

  useEffect(() => {
    onLocateErrorRef.current = onLocateError;
  }, [onLocateError]);

  useEffect(() => {
    setModelParams(modelParams);
  }, [modelParams]);

  const updateTileSource = useCallback(() => {
    const map = mapRef.current;
    if (!map || monthRef.current === null) return;

    versionRef.current += 1;
    const url = `sunnyd://{z}/{x}/{y}?month=${monthRef.current}&_v=${versionRef.current}`;

    const existingSource = map.getSource(SOURCE_ID);
    if (existingSource) {
      map.removeLayer(LAYER_ID);
      map.removeSource(SOURCE_ID);
    }

    map.addSource(SOURCE_ID, {
      type: "raster",
      tiles: [url],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 6,
    });

    map.addLayer({
      id: LAYER_ID,
      type: "raster",
      source: SOURCE_ID,
      paint: {
        "raster-opacity": 0.65,
        "raster-fade-duration": 0,
      },
    }, OUTLINES_ID);
  }, []);

  // Fly to a requested target (e.g. a search result or URL-shared point)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      focusRef.current = focus ?? null;
      return;
    }
    if (!focus) return;
    map.flyTo({ center: [focus.lon, focus.lat], zoom: focus.zoom });
  }, [focus]);

  // Marker on the selected point
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (!selected) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const el = document.createElement("div");
      el.className = "sunnyd-marker";
      el.setAttribute("aria-hidden", "true");
      markerRef.current = new maplibregl.Marker({ element: el });
    }
    markerRef.current.setLngLat([selected.lon, selected.lat]).addTo(map);
  }, [selected, mapReady]);

  // Keep the selected point visible above a bottom sheet (small screens): when it is newly
  // chosen, or when the sheet grows over it. Otherwise the visitor may have panned away.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !selected || bottomInset <= 0) return;

    const reveal = () => {
      const last = revealedRef.current;
      const { clientWidth: w, clientHeight: h } = map.getContainer();
      // Near the date line the map may be showing the next copy of the world
      const lon = selected.lon + 360 * Math.round((map.getCenter().lng - selected.lon) / 360);
      const { x, y } = map.project([lon, selected.lat]);
      const visibleAbove = (inset: number) => y >= TOP_CHROME_PX && y <= h - inset - 32;
      const wasVisible = x >= 0 && x <= w && visibleAbove(last.inset);
      revealedRef.current = { point: selected, inset: bottomInset };
      if (!visibleAbove(bottomInset) && (last.point !== selected || wasVisible)) {
        map.easeTo({
          center: [selected.lon, selected.lat],
          // Centre the point in the band between the top controls and the sheet
          offset: [0, (TOP_CHROME_PX - bottomInset) / 2],
          duration: 400,
        });
      }
    };

    // Let a fly-to (search, shared link) land before checking
    if (map.isMoving()) {
      map.once("moveend", reveal);
      return () => { map.off("moveend", reveal); };
    }
    reveal();
  }, [selected, bottomInset, mapReady]);

  // Re-render tiles when month or model params change (debounced for fast slider dragging)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      updateTileSource();
    }, 80);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [month, modelParams, updateTileSource]);

  // Initialize map once
  useEffect(() => {
    if (!containerRef.current) return;

    if (!protocolRegistered) {
      registerProtocol();
      // Sun tiles share MapLibre's image queue (16 by default) with the basemap, so
      // stalled basemap requests would block them. 64 leaves room for a screenful of each
      // while the map is still; "moveend" below covers the lower limit while it moves.
      maplibregl.setMaxParallelImageRequests(64);
      protocolRegistered = true;
    }

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">&copy; OpenStreetMap</a>',
          },
          outlines: {
            type: "vector",
            url: "https://tiles.openfreemap.org/planet",
            // Zoom 6 tiles split the ocean into blocks, whose edges would be drawn as coastline
            maxzoom: 5,
            attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">&copy; OpenMapTiles</a>',
          },
          // Natural Earth 1:110m coastline (public domain)
          "coastlines-far": { type: "geojson", data: `${import.meta.env.BASE_URL}data/coastline.json` },
        },
        layers: [
          { id: "osm", type: "raster", source: "osm" },
          // The sun layer goes between the basemap and these outlines
          {
            id: OUTLINES_ID,
            type: "line",
            source: "outlines",
            "source-layer": "boundary",
            filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1], ["!=", ["get", "disputed"], 1]],
            layout: { "line-join": "round" },
            paint: { "line-color": "#000000", "line-width": 0.6 },
          },
          {
            id: "disputed-outlines",
            type: "line",
            source: "outlines",
            "source-layer": "boundary",
            filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1], ["==", ["get", "disputed"], 1]],
            paint: { "line-color": "#000000", "line-width": 0.6, "line-dasharray": [6, 4] },
          },
          {
            id: "coastlines",
            type: "line",
            source: "outlines",
            "source-layer": "water",
            filter: ["==", ["get", "class"], "ocean"],
            layout: { "line-join": "round" },
            paint: { "line-color": "#000000", "line-width": 0.6 },
            minzoom: 2,
          },
          // Below zoom 2 OpenFreeMap's ocean has an edge down the date line, which would be drawn
          {
            id: "coastlines-far",
            type: "line",
            source: "coastlines-far",
            layout: { "line-join": "round" },
            paint: { "line-color": "#000000", "line-width": 0.6 },
            maxzoom: 2,
          },
        ],
      },
      center: [0, 20],
      zoom: 2,
      maxZoom: 6,
      hash: "map",
      // Rotation/tilt serve no purpose here — keep the map north-up and flat
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();

    // No compass — the map is never rotated, and the dial reads as a spinner
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const geolocate = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: false, timeout: LOCATE_TIMEOUT_MS },
      trackUserLocation: false,
    });
    // The handler below moves the map instead: the control would put the exact position in the
    // URL hash, and move even when another place has been chosen while waiting
    geolocate._updateCamera = () => {};
    map.addControl(geolocate, "top-right");
    const container = containerRef.current;
    const onLocateClick = (e: MouseEvent) => {
      if ((e.target as Element).closest(".maplibregl-ctrl-geolocate")) chosenSinceLocateRef.current = false;
    };
    container.addEventListener("click", onLocateClick, true);
    geolocate.on("geolocate", (pos) => {
      if (chosenSinceLocateRef.current) return;
      const point = approximatePosition(pos);
      map.flyTo({ center: [point.lon, point.lat], zoom: 5 });
      onMapClickRef.current(point);
    });

    geolocate.on("error", (err: GeolocationPositionError) => {
      // MapLibre disables the button on a refusal (1), so always explain that
      if (err.code === 1 || !chosenSinceLocateRef.current) onLocateErrorRef.current(locateErrorMessage(err.code));
    });

    // Not "load": that waits for every basemap tile, so a stalled one would hold back the sun
    // layer. Fires again when a lost WebGL context is restored.
    map.on("style.load", () => {
      mapRef.current = map;
      setMapReady(true);
      setModelParams(paramsRef.current);
      // This draw covers any update still waiting on the debounce
      if (debounceRef.current) clearTimeout(debounceRef.current);
      updateTileSource();
      // Apply a focus requested before the map finished loading
      const f = focusRef.current;
      if (f) map.jumpTo({ center: [f.lon, f.lat], zoom: f.zoom });
      focusRef.current = null;
    });
    // While moving, MapLibre allows only 8 image requests, and nothing restarts its queue
    // afterwards. Stalled basemap tiles can hold all 8, so ask for the sun tiles again.
    let redrawTimer: ReturnType<typeof setTimeout> | undefined;
    map.on("movestart", () => clearTimeout(redrawTimer));
    map.on("moveend", () => {
      clearTimeout(redrawTimer);
      redrawTimer = setTimeout(() => {
        if (mapRef.current && map.getSource(SOURCE_ID) && !map.isSourceLoaded(SOURCE_ID)) updateTileSource();
      }, REDRAW_MS);
    });

    let restoreTimer: ReturnType<typeof setInterval> | undefined;
    map.on("style.load", () => clearInterval(restoreTimer));
    map.on("webglcontextlost", () => {
      mapRef.current = null;
      setMapReady(false);
      let waited = 0;
      clearInterval(restoreTimer);
      restoreTimer = setInterval(() => {
        // Browsers may hold off restoring until the page is visible again
        if (!document.hidden && ++waited >= CONTEXT_RESTORE_SECONDS) setContextGone(true);
      }, 1000);
    });

    // Keyboard: arrows pan (MapLibre), Enter/Space checks the point under the crosshair
    const canvas = map.getCanvas();
    canvas.setAttribute("aria-label", "Map. Arrow keys pan, plus and minus zoom, Enter checks the centre point.");
    const onKeyDown = (e: KeyboardEvent) => {
      setKeyboardFocus(true);
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      const c = map.getCenter();
      const lon = (((c.lng % 360) + 540) % 360) - 180;
      onMapClickRef.current({ lat: c.lat, lon });
    };
    const onFocus = () => setKeyboardFocus(canvas.matches(":focus-visible"));
    const onBlur = () => setKeyboardFocus(false);
    canvas.addEventListener("keydown", onKeyDown);
    canvas.addEventListener("focus", onFocus);
    canvas.addEventListener("blur", onBlur);

    map.on("click", (e) => {
      const lon = (((e.lngLat.lng % 360) + 540) % 360) - 180;
      onMapClickRef.current({ lat: e.lngLat.lat, lon });
    });

    return () => {
      container.removeEventListener("click", onLocateClick, true);
      clearTimeout(redrawTimer);
      clearInterval(restoreTimer);
      canvas.removeEventListener("keydown", onKeyDown);
      canvas.removeEventListener("focus", onFocus);
      canvas.removeEventListener("blur", onBlur);
      mapRef.current = null;
      markerRef.current = null;
      setMapReady(false);
      map.remove();
    };
  }, [updateTileSource]);

  // Hands over to the error boundary's "map can't be shown"
  if (contextGone) throw new Error("WebGL context was not restored");

  return (
    <div className="relative flex-1 h-full">
      <div ref={containerRef} className="h-full w-full" />
      {keyboardFocus && (
        <div className="sunnyd-crosshair" aria-hidden="true" />
      )}
    </div>
  );
}
