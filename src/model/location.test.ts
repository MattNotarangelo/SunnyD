import { expect, it } from "vitest";
import { approximatePosition } from "./location";

it("rounds a device position to about 1 km", () => {
  const coords = { latitude: 51.507351, longitude: -0.127758 } as GeolocationCoordinates;
  expect(approximatePosition({ coords })).toEqual({ lat: 51.51, lon: -0.13 });
});
