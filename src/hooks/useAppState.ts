import { useCallback, useState } from "react";
import { METHODOLOGY } from "../api/methodology";
import type { AppState } from "../types";

const STORAGE_KEY = "sunnyd_state";

const DEFAULTS: AppState = {
  month: new Date().getMonth() + 1,
  skinType: 2,
  coverage: 0.25,
  coveragePreset: "weather_adjusted",
  colorblindMode: false,
  skinTypeChosen: false,
  selLat: null,
  selLon: null,
};

/** Like Number(), but blank and null are missing rather than 0. */
function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() ? Number(value) : NaN;
}

function clampInt(value: unknown, min: number, max: number): number | null {
  const n = toNumber(value);
  if (!Number.isFinite(n)) return null;
  const i = Math.round(n);
  return Math.max(min, Math.min(max, i));
}

function clampFraction(value: unknown): number | null {
  const n = toNumber(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, n));
}

function clampCoord(value: unknown, limit: number): number | null {
  const n = toNumber(value);
  if (!Number.isFinite(n)) return null;
  if (n < -limit || n > limit) return null;
  return n;
}

function parsePreset(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (value === "weather_adjusted") return value;
  if (typeof value === "string" && Object.hasOwn(METHODOLOGY.exposure_presets, value)) return value;
  return undefined;
}

function readURL(): Partial<AppState> {
  const p = new URLSearchParams(window.location.search);
  const result: Partial<AppState> = {};
  if (p.has("month")) {
    const month = clampInt(p.get("month"), 1, 12);
    if (month !== null) result.month = month;
  }
  if (p.has("skin")) {
    const skinType = clampInt(p.get("skin"), 1, 6);
    if (skinType !== null) result.skinType = skinType;
  }
  if (p.has("cov")) {
    const coverage = clampFraction(p.get("cov"));
    if (coverage !== null) {
      result.coverage = coverage;
      // writeURL leaves `preset` out for custom coverage
      result.coveragePreset = null;
    }
  }
  if (p.has("preset")) {
    const preset = parsePreset(p.get("preset"));
    if (preset !== undefined) result.coveragePreset = preset;
  }
  if (p.has("cb")) {
    result.colorblindMode = p.get("cb") === "1";
  }
  if (p.has("lat") && p.has("lon")) {
    const lat = clampCoord(p.get("lat"), 90);
    const lon = clampCoord(p.get("lon"), 180);
    if (lat !== null && lon !== null) {
      result.selLat = lat;
      result.selLon = lon;
    }
  }
  return result;
}

function readStorage(): Partial<AppState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed === "object" && parsed !== null) return parsed;
  } catch {
    /* ignore */
  }
  return {};
}

function urlFor(state: AppState): string {
  const p = new URLSearchParams();
  p.set("month", String(state.month));
  p.set("skin", String(state.skinType));
  p.set("cov", String(state.coverage));
  if (state.coveragePreset) p.set("preset", state.coveragePreset);
  if (state.colorblindMode) p.set("cb", "1");
  if (state.selLat !== null && state.selLon !== null) {
    p.set("lat", String(state.selLat));
    p.set("lon", String(state.selLon));
  }
  // Preserve the hash — the map viewport lives there (MapLibre hash option)
  return `?${p.toString()}${window.location.hash}`;
}

const URL_RETRY_MS = 1000;
let urlRetry: ReturnType<typeof setTimeout> | undefined;

function writeURL(state: AppState) {
  clearTimeout(urlRetry);
  try {
    window.history.replaceState(null, "", urlFor(state));
  } catch {
    // Safari throws when the URL changes too often (fast slider drags): try again shortly
    urlRetry = setTimeout(() => writeURL(state), URL_RETRY_MS);
  }
}

function writeStorage(state: AppState) {
  try {
    // The selected point is shareable URL state, not a stored preference
    const prefs = {
      month: state.month,
      skinType: state.skinType,
      coverage: state.coverage,
      coveragePreset: state.coveragePreset,
      colorblindMode: state.colorblindMode,
      skinTypeChosen: state.skinTypeChosen,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

function persist(state: AppState) {
  writeURL(state);
  writeStorage(state);
}

function initState(): AppState {
  const url = readURL();
  const stored = readStorage();
  const merged = { ...DEFAULTS, ...stored, ...url };
  const month = clampInt(merged.month, 1, 12) ?? DEFAULTS.month;
  // Skin type describes the viewer, not the place: a shared link's `skin`
  // only fills in when this visitor hasn't chosen one yet. Older saves have
  // no flag, so a stored non-default type counts as chosen.
  const storedSkin = clampInt(stored.skinType, 1, 6);
  const skinTypeChosen =
    typeof stored.skinTypeChosen === "boolean"
      ? stored.skinTypeChosen
      : storedSkin !== null && storedSkin !== DEFAULTS.skinType;
  const skinType =
    (skinTypeChosen ? storedSkin : null) ?? clampInt(url.skinType, 1, 6) ?? storedSkin ?? DEFAULTS.skinType;
  const parsedPreset = parsePreset(merged.coveragePreset);
  const coveragePreset = parsedPreset === undefined ? DEFAULTS.coveragePreset : parsedPreset;
  // A named preset fixes the coverage, so a mismatched link can't mislabel the answer
  const presetCoverage = coveragePreset === null ? undefined : METHODOLOGY.exposure_presets[coveragePreset];
  const coverage = presetCoverage ?? clampFraction(merged.coverage) ?? DEFAULTS.coverage;
  const colorblindMode = typeof merged.colorblindMode === "boolean" ? merged.colorblindMode : DEFAULTS.colorblindMode;
  // The selected point only ever comes from the URL
  const selLat = clampCoord(url.selLat, 90);
  const selLon = clampCoord(url.selLon, 180);
  const hasPoint = selLat !== null && selLon !== null;
  return {
    month,
    skinType,
    coverage,
    coveragePreset,
    colorblindMode,
    skinTypeChosen,
    selLat: hasPoint ? selLat : null,
    selLon: hasPoint ? selLon : null,
  };
}

export function useAppState() {
  const [state, setStateRaw] = useState<AppState>(initState);

  const update = useCallback((patch: Partial<AppState>) => {
    setStateRaw((prev) => {
      const next = { ...prev, ...patch };
      persist(next);
      return next;
    });
  }, []);

  return {
    ...state,
    /** Link to the view with `month` on screen, right even while the address bar is behind. */
    shareUrl: (month: number) => new URL(urlFor({ ...state, month }), window.location.href).href,
    setMonth: (month: number) => update({ month }),
    setSkinType: (skinType: number) => update({ skinType, skinTypeChosen: true }),
    setCoverage: (coverage: number, coveragePreset: string | null) =>
      update({ coverage, coveragePreset }),
    setColorblindMode: (colorblindMode: boolean) => update({ colorblindMode }),
    setSelected: (selLat: number | null, selLon: number | null) =>
      update({ selLat, selLon }),
  };
}
