import { afterEach, expect, it, vi } from "vitest";
import { addProtocol } from "maplibre-gl";
import type { ModelParams } from "../types";
import { minutesToColorPacked } from "./colorScale";
import { registerProtocol, setModelParams } from "./tileProtocol";

vi.mock("maplibre-gl", () => ({ addProtocol: vi.fn() }));
vi.mock("./gridData", () => ({
  // First pixel has no data, second has no UV, the rest 3000 J (encoded ×3)
  sampleTile: () => new Uint16Array(256 * 256).fill(9000).fill(0xffff, 0, 1).fill(0, 1, 2),
}));

afterEach(() => vi.unstubAllGlobals());

it("hands MapLibre a coloured ImageBitmap", async () => {
  // jsdom has neither; pass the pixels through so they can be checked
  vi.stubGlobal("ImageData", function (data: Uint8ClampedArray, width: number, height: number) {
    return { data, width, height };
  });
  vi.stubGlobal("createImageBitmap", async (image: ImageData) => image);
  setModelParams({
    skinType: 1, fCover: 0.25, kSkin: 1, kMinutes: 20, encodingScale: 3, weatherAdjusted: false,
    month: 6, tempEncodingScale: 100, tempOffset: 50, colorPalette: "default",
  } satisfies ModelParams);
  registerProtocol();
  const handler = vi.mocked(addProtocol).mock.calls[0][1];

  const { data } = await handler({ url: "sunnyd://0/0/0?month=6&_v=1" }, new AbortController());

  const image = data as unknown as ImageData;
  expect([image.width, image.height]).toEqual([256, 256]);
  const expected = new Uint32Array([
    minutesToColorPacked(0, false, true),
    minutesToColorPacked(Infinity, true, false),
    minutesToColorPacked(20 / (3 * 0.25), false, false),
  ]);
  expect(new Uint32Array(image.data.buffer).slice(0, 3)).toEqual(expected);
});
