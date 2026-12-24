/**
 * Device position rounded to ~1 km. The point goes into the shareable URL and
 * to the geocoder, so it must not identify a visitor's home.
 */
export function approximatePosition({ coords }: Pick<GeolocationPosition, "coords">): { lat: number; lon: number } {
  return { lat: Number(coords.latitude.toFixed(2)), lon: Number(coords.longitude.toFixed(2)) };
}
