/**
 * Per-month binary grid loader, tile sampler, and point sampler.
 *
 * Each file (e.g. /data/uv_3.bin) contains a 20-byte header followed by
 * one month of spatially delta-encoded nlat×nlon values.
 *
 * Header (little-endian):
 *   nlat(u16) nlon(u16) lat0(f32) latStep(f32) lon0(f32) lonStep(f32)
 *
 * Data: column 0 is absolute uint16 (stored as int16 on disk),
 *       columns 1+ are int16 deltas from the left neighbor.
 * 0xFFFF = no-data.
 */

const HEADER_BYTES = 20;
const NODATA_U16 = 0xffff;
const TILE_SIZE = 256;

interface GridHeader {
  nlat: number;
  nlon: number;
  lat0: number;
  latStep: number;
  lon0: number;
  lonStep: number;
}

interface MonthGrid {
  header: GridHeader;
  data: Uint16Array;
}

type Layer = "uv" | "temp";

function parseHeader(buf: ArrayBuffer): GridHeader {
  const view = new DataView(buf, 0, HEADER_BYTES);
  return {
    nlat: view.getUint16(0, true),
    nlon: view.getUint16(2, true),
    lat0: view.getFloat32(4, true),
    latStep: view.getFloat32(8, true),
    lon0: view.getFloat32(12, true),
    lonStep: view.getFloat32(16, true),
  };
}

// ── Progress tracking ────────────────────────────────────────────────

const TOTAL_GRIDS = 24; // 12 months × 2 layers

type LoadingCallback = (loaded: number, total: number, pending: number) => void;
let onProgress: LoadingCallback | null = null;
const listeners = new Set<() => void>();

/** Calls back whenever grids start, finish or fail. Returns the unsubscribe function. */
export function subscribeToGrids(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Register a callback to observe grid loading: loaded out of 24, and how many are still in flight. */
export function setProgressCallback(cb: LoadingCallback | null): void {
  onProgress = cb;
  // Report what's already loaded; grids may finish before a listener registers
  notifyProgress();
}

function notifyProgress(): void {
  for (const listener of listeners) listener();
  if (!onProgress) return;
  let loaded = 0;
  for (let m = 1; m <= 12; m++) {
    if (cache.uv.has(m)) loaded++;
    if (cache.temp.has(m)) loaded++;
  }
  onProgress(loaded, TOTAL_GRIDS, inflight.uv.size + inflight.temp.size);
}

// ── Per-month cache ──────────────────────────────────────────────────

const cache: Record<Layer, Map<number, MonthGrid>> = {
  uv: new Map(),
  temp: new Map(),
};

const inflight: Record<Layer, Map<number, Promise<MonthGrid>>> = {
  uv: new Map(),
  temp: new Map(),
};

// ── Retry logic ─────────────────────────────────────────────────────

const MAX_RETRIES = 2;
const BASE_DELAY_MS = 1000;

function isRetryable(error: unknown): boolean {
  // fetch rejects with a TypeError on network failure; the message varies by browser
  if (error instanceof TypeError) return true;
  if (error instanceof Error) {
    // Match our own "Grid fetch failed" messages with 5xx status
    const statusMatch = error.message.match(/\((\d+)\)$/);
    if (statusMatch) {
      const status = parseInt(statusMatch[1], 10);
      return status >= 500 || status === 408 || status === 429;
    }
  }
  return false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const STALL_SECONDS = 15;
const OWN_STALL_SECONDS = 60;
let chunksReceived = 0;

/**
 * Download a grid, giving up only when no grid has received data for STALL_SECONDS.
 * Shared across grids because the browser queues them: a slow link is not a stall.
 * A grid that has begun arriving also gives up on its own silence, after longer: on a slow
 * link its turn to receive data can be many seconds apart.
 * Counts ticks, not clock time, so time spent asleep or in the background is not a stall either.
 */
async function download(url: string, name: string): Promise<ArrayBuffer> {
  const controller = new AbortController();
  let seen = chunksReceived;
  let quietSeconds = 0;
  let started = false;
  let ownQuietSeconds = 0;
  const watchdog = setInterval(() => {
    quietSeconds = chunksReceived === seen ? quietSeconds + 1 : 0;
    seen = chunksReceived;
    if (started) ownQuietSeconds++;
    if (quietSeconds >= STALL_SECONDS || ownQuietSeconds >= OWN_STALL_SECONDS) controller.abort();
  }, 1000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`Grid fetch failed: ${name} (${resp.status})`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = resp.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      chunksReceived++;
      started = true;
      ownQuietSeconds = 0;
      chunks.push(value);
      size += value.byteLength;
    }
    const out = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out.buffer;
  } catch (err) {
    // A TypeError, like other network failures, so it is retried
    if (controller.signal.aborted) throw new TypeError(`Grid download stalled: ${name}`);
    throw err;
  } finally {
    clearInterval(watchdog);
  }
}

/**
 * Decode spatial delta encoding: column 0 is absolute (uint16 reinterpreted
 * as int16), columns 1+ are int16 deltas from the left neighbor.
 */
function decodeSpatialDelta(buf: ArrayBuffer, header: GridHeader): Uint16Array {
  const { nlat, nlon } = header;
  const i16 = new Int16Array(buf, HEADER_BYTES);
  const out = new Uint16Array(nlat * nlon);

  for (let row = 0; row < nlat; row++) {
    const base = row * nlon;
    let acc = i16[base] & 0xffff;
    out[base] = acc;
    for (let col = 1; col < nlon; col++) {
      acc = (acc + i16[base + col]) & 0xffff;
      out[base + col] = acc;
    }
  }
  return out;
}

async function fetchWithRetry(url: string, layer: Layer, month: number): Promise<MonthGrid> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const buf = await download(url, `${layer}_${month}.bin`);
      const header = buf.byteLength >= HEADER_BYTES ? parseHeader(buf) : null;
      // An HTML fallback page or undecoded file would otherwise read as real UV values
      if (!header || buf.byteLength !== HEADER_BYTES + header.nlat * header.nlon * 2) {
        throw new Error(`Grid data is invalid: ${layer}_${month}.bin`);
      }
      const data = decodeSpatialDelta(buf, header);
      return { header, data };
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES && isRetryable(err)) {
        await delay(BASE_DELAY_MS * 2 ** attempt);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function fetchMonthGrid(layer: Layer, month: number): Promise<MonthGrid> {
  const existing = cache[layer].get(month);
  if (existing) return existing;

  let promise = inflight[layer].get(month);
  if (!promise) {
    const url = `${import.meta.env.BASE_URL}data/${layer}_${month}.bin`;
    promise = fetchWithRetry(url, layer, month)
      .then((grid) => {
        cache[layer].set(month, grid);
        return grid;
      })
      .finally(() => {
        inflight[layer].delete(month);
        notifyProgress();
      });
    inflight[layer].set(month, promise);
    notifyProgress();
  }
  return promise;
}

// ── Public loading API ───────────────────────────────────────────────

/** Load UV + temp grids for a specific month. */
export async function loadMonth(month: number): Promise<void> {
  await Promise.all([fetchMonthGrid("uv", month), fetchMonthGrid("temp", month)]);
}

/** Whether both UV and temp grids are loaded for a given month. */
export function monthReady(month: number): boolean {
  return cache.uv.has(month) && cache.temp.has(month);
}

/** Whether all 12 months are loaded for both layers. */
export function allMonthsReady(): boolean {
  for (let m = 1; m <= 12; m++) {
    if (!cache.uv.has(m) || !cache.temp.has(m)) return false;
  }
  return true;
}

/** Wait before downloading for a newly picked month, so a slider drag skips the ones it passes. */
export const MONTH_SETTLE_MS = 150;

/** All months, nearest to `from` first. */
function monthsFrom(from: number): number[] {
  return [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].map((d) => ((from - 1 + d + 12) % 12) + 1);
}

/**
 * Background-load the remaining months one at a time, nearest to `from` first,
 * so a month the visitor asks for doesn't compete with every other download.
 * Leaves `from` to the caller, who has just tried it: if it failed, retrying would hold up the rest.
 */
export async function prefetchAllMonths(from: number, signal: AbortSignal): Promise<void> {
  for (const month of monthsFrom(from).slice(1)) {
    if (signal.aborted) return;
    try {
      await loadMonth(month);
    } catch (err) {
      // It is fetched again, and reported, when it is needed
      console.error(`Prefetch failed for month ${month}`, err);
    }
  }
}

/**
 * Load all 12 months for both layers, in the prefetch's order so the two share
 * downloads, once the month has settled. Rejects on the first failure or when aborted.
 */
export async function loadAllMonths(from: number, signal: AbortSignal): Promise<void> {
  await delay(MONTH_SETTLE_MS);
  for (const month of monthsFrom(from)) {
    signal.throwIfAborted();
    await loadMonth(month);
  }
}

// ── Mercator helpers ─────────────────────────────────────────────────

function mercatorLatArray(z: number, y: number, height: number): Float32Array {
  const n = 2 ** z;
  const lats = new Float32Array(height);
  for (let row = 0; row < height; row++) {
    const yFrac = y + (row + 0.5) / height;
    const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * yFrac) / n)));
    lats[row] = (latRad * 180) / Math.PI;
  }
  return lats;
}

function tileLonArray(z: number, x: number, width: number): Float32Array {
  const n = 2 ** z;
  const lonMin = (x / n) * 360 - 180;
  const lonMax = ((x + 1) / n) * 360 - 180;
  const lons = new Float32Array(width);
  const step = (lonMax - lonMin) / width;
  for (let col = 0; col < width; col++) {
    lons[col] = lonMin + (col + 0.5) * step;
  }
  return lons;
}

// ── Grid sampling ────────────────────────────────────────────────────

function nearestIndex(value: number, origin: number, step: number, count: number): number {
  const idx = Math.round((value - origin) / step);
  return idx < 0 ? 0 : idx >= count ? count - 1 : idx;
}

/**
 * Sample a 256×256 tile from the cached grid (must already be loaded).
 * Returns a Uint16Array of TILE_SIZE² raw encoded values.
 */
export function sampleTile(
  layer: Layer,
  month: number,
  z: number,
  x: number,
  y: number,
): Uint16Array {
  const grid = cache[layer].get(month);
  if (!grid) throw new Error(`Grid not loaded: ${layer} month ${month}`);

  const { nlat, nlon, lat0, latStep, lon0, lonStep } = grid.header;

  const lats = mercatorLatArray(z, y, TILE_SIZE);
  const lons = tileLonArray(z, x, TILE_SIZE);

  const rowIndices = new Int32Array(TILE_SIZE);
  for (let r = 0; r < TILE_SIZE; r++) {
    rowIndices[r] = nearestIndex(lats[r], lat0, latStep, nlat);
  }
  const colIndices = new Int32Array(TILE_SIZE);
  for (let c = 0; c < TILE_SIZE; c++) {
    colIndices[c] = nearestIndex(lons[c], lon0, lonStep, nlon);
  }

  const out = new Uint16Array(TILE_SIZE * TILE_SIZE);
  for (let r = 0; r < TILE_SIZE; r++) {
    const rowBase = rowIndices[r] * nlon;
    const outBase = r * TILE_SIZE;
    for (let c = 0; c < TILE_SIZE; c++) {
      out[outBase + c] = grid.data[rowBase + colIndices[c]];
    }
  }
  return out;
}

/**
 * Look up a single decoded value from the cached grid.
 * Returns the physical value (J/m²/day for UV, °C for temp) or NaN.
 */
export function samplePoint(
  layer: Layer,
  month: number,
  lat: number,
  lon: number,
  encodingScale: number,
  encodingOffset: number,
): number {
  const grid = cache[layer].get(month);
  if (!grid) return NaN;

  const { nlat, nlon, lat0, latStep, lon0, lonStep } = grid.header;
  const row = nearestIndex(lat, lat0, latStep, nlat);
  const col = nearestIndex(lon, lon0, lonStep, nlon);
  const raw = grid.data[row * nlon + col];
  if (raw === NODATA_U16) return NaN;
  return raw / encodingScale - encodingOffset;
}
