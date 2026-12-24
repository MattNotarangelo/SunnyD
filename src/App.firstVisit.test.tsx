import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import App from "./App";

const load = vi.hoisted(() => ({ ready: false, finish: () => {} }));

vi.mock("./components/MapView", () => ({
  MapView: ({ onMapClick }: { onMapClick: (i: { lat: number; lon: number }) => void }) => (
    <button onClick={() => onMapClick({ lat: 38.72, lon: -9.14 })}>map</button>
  ),
}));

vi.mock("./model/gridData", async (original) => ({
  ...(await original<typeof import("./model/gridData")>()),
  // February loads only when the test says so
  monthReady: (m: number) => m !== 2 || load.ready,
  loadMonth: () => new Promise<void>((resolve) => { load.finish = resolve; }),
  loadAllMonths: async () => {},
  prefetchAllMonths: () => {},
  subscribeToGrids: () => () => {},
  samplePoint: (layer: string) => (layer === "uv" ? 3000 : 15),
}));

const getCurrentPosition = vi.fn();
const HOME = { coords: { latitude: 51.507351, longitude: -0.127758 } };
const locateButton = () => screen.getByRole("button", { name: "Use my location" });

beforeEach(() => {
  localStorage.clear();
  load.ready = false;
  window.history.replaceState(null, "", "/?month=1");
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", async () => new Response('{"features":[]}'));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  getCurrentPosition.mockReset();
  Reflect.deleteProperty(navigator, "geolocation");
});

describe("first visit", () => {
  it("opens the located point, rounded, and moves focus into the card", async () => {
    render(<App />);
    locateButton().focus();
    fireEvent.click(locateButton());
    act(() => getCurrentPosition.mock.calls[0][0](HOME));

    const heading = await screen.findByRole("heading", { name: /51\.51° N/ });
    expect(document.activeElement).toBe(heading);
    expect(window.location.search).toContain("lat=51.51&lon=-0.13");
  });

  it("requests once at a time, then offers search and a retry on failure", () => {
    render(<App />);
    fireEvent.click(locateButton());
    fireEvent.click(screen.getByRole("button", { name: /Finding your location/ }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);

    act(() => getCurrentPosition.mock.calls[0][1]());
    expect(screen.getByText(/Couldn’t find your location/)).toBeTruthy();
    fireEvent.click(locateButton());
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
  });

  it("explains that location is blocked, and keeps saying so", () => {
    vi.useFakeTimers();
    render(<App />);
    fireEvent.click(locateButton());
    act(() => getCurrentPosition.mock.calls[0][1]({ code: 1 }));
    act(() => void vi.advanceTimersByTime(20_000));
    expect(screen.getByText(/allow location in your browser settings/)).toBeTruthy();
  });

  it("fails when the browser has no geolocation", () => {
    Reflect.deleteProperty(navigator, "geolocation");
    render(<App />);
    fireEvent.click(locateButton());
    expect(screen.getByText(/Couldn’t find your location/)).toBeTruthy();
  });

  it("gives up when the permission prompt is never answered", () => {
    vi.useFakeTimers();
    render(<App />);
    fireEvent.click(locateButton());
    act(() => void vi.advanceTimersByTime(15_000));
    expect(screen.getByText(/Couldn’t find your location/)).toBeTruthy();

    // Allowing late still works
    act(() => getCurrentPosition.mock.calls[0][0](HOME));
    expect(window.location.search).toContain("lat=51.51");
  });

  it("ignores an earlier attempt once the visitor has retried", () => {
    vi.useFakeTimers();
    render(<App />);
    fireEvent.click(locateButton());
    act(() => void vi.advanceTimersByTime(15_000));
    fireEvent.click(locateButton());
    act(() => getCurrentPosition.mock.calls[0][1]());
    expect(screen.getByRole("button", { name: /Finding your location/ })).toBeTruthy();
  });

  it("ignores a late location once a place is chosen", async () => {
    render(<App />);
    fireEvent.click(locateButton());
    fireEvent.click(screen.getByText("map"));
    act(() => getCurrentPosition.mock.calls[0][0](HOME));
    expect(await screen.findByRole("heading", { name: /38\.72° N/ })).toBeTruthy();
    expect(window.location.search).toContain("lat=38.72");
  });

  it("honours a location granted while a new month loads", async () => {
    render(<App />);
    await act(async () => {}); // January is recorded as the last loaded month
    fireEvent.click(locateButton());
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByText(/Loading February… Still showing January/)).toBeTruthy();
    act(() => getCurrentPosition.mock.calls[0][0](HOME));
    expect(await screen.findByRole("heading", { name: /51\.51° N/ })).toBeTruthy();
    expect(screen.getByText(/per day in January/)).toBeTruthy();

    // The open card stays, keeps focus where it was, and updates once the month arrives
    const next = screen.getByRole("button", { name: "Next month" });
    next.focus();
    load.ready = true;
    await act(async () => load.finish());
    expect(screen.getByText(/per day in February/)).toBeTruthy();
    expect(screen.queryByText(/Still showing/)).toBeNull();
    expect(document.activeElement).toBe(next);
  });

  it("asks for a skin type in the answer card until one is picked", async () => {
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByText("map"));
    expect(screen.queryByRole("button", { name: "Use my location" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: /^Type VI:/ }));
    expect(screen.queryByText("Which skin is closest to yours?")).toBeNull();
    expect(screen.getByText(/For skin type VI/)).toBeTruthy();
    expect(document.activeElement?.textContent).toMatch(/For skin type VI/);

    unmount();
    render(<App />);
    expect(await screen.findByText(/For skin type VI/)).toBeTruthy();
    expect(screen.queryByText("Which skin is closest to yours?")).toBeNull();
  });

  it("asks visitors arriving from a shared link too", async () => {
    window.history.replaceState(null, "", "/?lat=51.5&lon=-0.1&skin=5&month=6");
    render(<App />);
    expect(await screen.findByText("Which skin is closest to yours?")).toBeTruthy();
    expect(screen.getByText(/assumes type V,/)).toBeTruthy();
  });

  it("keeps asking after a shared link's skin type was saved without being picked", async () => {
    window.history.replaceState(null, "", "/?lat=51.5&lon=-0.1&skin=5&month=6");
    const { unmount } = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    unmount();

    window.history.replaceState(null, "", "/");
    render(<App />);
    fireEvent.click(screen.getByText("map"));
    expect(await screen.findByText(/assumes type V,/)).toBeTruthy();
  });

  it("stops asking when the assumed type is confirmed in settings", async () => {
    render(<App />);
    fireEvent.click(screen.getByText("map"));
    expect(await screen.findByText("Which skin is closest to yours?")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /^Type II:/ }));
    expect(screen.getByText(/For skin type II /)).toBeTruthy();
  });

  it("does not mention darker skin when the darkest type is assumed", async () => {
    window.history.replaceState(null, "", "/?lat=51.5&lon=-0.1&skin=6&month=6");
    render(<App />);
    expect(await screen.findByText(/assumes type VI,/)).toBeTruthy();
    expect(screen.queryByText(/Darker skin/)).toBeNull();
  });
});
