/**
 * Device position rounded to ~1 km. The point goes into the shareable URL and
 * to the geocoder, so it must not identify a visitor's home.
 */
export function approximatePosition({ coords }: Pick<GeolocationPosition, "coords">): { lat: number; lon: number } {
  return { lat: Number(coords.latitude.toFixed(2)), lon: Number(coords.longitude.toFixed(2)) };
}

/** What to tell the visitor when locating fails; `code` is GeolocationPositionError's. */
export function locateErrorMessage(code?: number): string {
  // 1 covers both a block and a prompt that was only closed. Reload, because MapLibre
  // disables its button either way.
  return code === 1
    ? "Location wasn\u2019t allowed. Search for a place, or allow location in your browser and reload."
    : "Couldn\u2019t find your location. Try again, or search for a place.";
}

/** Without this the browser can wait forever. */
export const LOCATE_TIMEOUT_MS = 15_000;
