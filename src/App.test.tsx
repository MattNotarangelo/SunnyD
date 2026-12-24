import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import App from './App.tsx';

const grids = vi.hoisted(() => ({ ready: new Set<number>(), loadMonth: vi.fn(), prefetch: vi.fn(), listeners: new Set<() => void>() }));

vi.mock('./model/gridData', () => ({
  MONTH_SETTLE_MS: 150,
  loadMonth: grids.loadMonth,
  monthReady: (m: number) => grids.ready.has(m),
  prefetchAllMonths: grids.prefetch,
  setProgressCallback: () => {},
  subscribeToGrids: (cb: () => void) => {
    grids.listeners.add(cb);
    return () => grids.listeners.delete(cb);
  },
}));
const map = vi.hoisted(() => ({ broken: false }));
vi.mock('./components/MapView', () => ({
  MapView: ({ month, onMapClick }: { month: number; onMapClick: (p: { lat: number; lon: number }) => void }) => {
    if (map.broken) throw new Error('Failed to initialize WebGL');
    return <button data-testid="map" onClick={() => onMapClick({ lat: 5, lon: 5 })}>{month}</button>;
  },
}));

const tooltip = vi.hoisted(() => ({ brokenLat: null as number | null }));
vi.mock('./components/Tooltip', () => ({
  Tooltip: ({ lat, month, shareUrl, monthNotice }: { lat: number; month: number; shareUrl: () => string; monthNotice: ReactNode }) => {
    if (lat === tooltip.brokenLat && month === 1) throw new Error('bad point');
    return <div data-testid="estimate" data-share={shareUrl()}>{lat}{monthNotice}</div>;
  },
}));
vi.mock('./components/AboutModal', () => ({
  AboutModal: () => { throw new Error('chunk failed'); },
}));

const succeed = async (m: number) => { grids.ready.add(m); };

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/?month=1');
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  grids.ready.clear();
  grids.prefetch.mockClear();
  grids.loadMonth.mockReset().mockImplementation(succeed);
  map.broken = false;
  tooltip.brokenLat = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('App when data fails to load', () => {
  it('keeps the last loaded month on the map and offers a retry', async () => {
    render(<App />);
    expect((await screen.findByTestId('map')).textContent).toBe('1');

    grids.loadMonth.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));

    expect(await screen.findByText(/Couldn’t load February. Still showing January/)).toBeTruthy();
    expect(screen.getByTestId('map').textContent).toBe('1');
    expect(grids.prefetch).toHaveBeenLastCalledWith(2, expect.objectContaining({ aborted: false }));

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('map').textContent).toBe('2'));
  });

  it('shares the month on screen, and moves on once another loader fetches the chosen one', async () => {
    window.history.replaceState(null, '', '/?month=1&lat=10&lon=10');
    render(<App />);
    const estimate = await screen.findByTestId('estimate');
    grids.loadMonth.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(estimate.contains(await screen.findByText(/Couldn’t load February/))).toBe(true);
    expect(new URL(estimate.dataset.share!).searchParams.get('month')).toBe('1');

    act(() => {
      grids.ready.add(2);
      grids.listeners.forEach((cb) => cb());
    });

    expect(screen.getByTestId('map').textContent).toBe('2');
    expect(screen.queryByText(/Couldn’t load February/)).toBeNull();
  });

  it('offers other months when the remembered one cannot load', async () => {
    grids.loadMonth.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<App />);
    await screen.findByText(/sun data for January/);

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));

    await waitFor(() => expect(screen.getByTestId('map').textContent).toBe('2'));
  });

  it('brings back a failed estimate when the month changes', async () => {
    window.history.replaceState(null, '', '/?month=1&lat=10&lon=10');
    tooltip.brokenLat = 10;
    render(<App />);
    await screen.findByText(/Couldn’t open this estimate/);

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));

    expect(await screen.findByTestId('estimate')).toBeTruthy();
  });

  it('recovers when the connection returns', async () => {
    grids.loadMonth.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<App />);
    await screen.findByRole('alert');

    fireEvent(window, new Event('online'));

    await waitFor(() => expect(screen.getByTestId('map').textContent).toBe('1'));
  });

  it('keeps search usable when the map cannot start', async () => {
    map.broken = true;
    render(<App />);

    expect(await screen.findByText(/map can’t be shown/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use my location' })).toBeNull();
    expect(screen.getByRole('combobox')).toBeTruthy();
  });

  it('lets a failed estimate be closed, or replaced by another place', async () => {
    window.history.replaceState(null, '', '/?month=1&lat=10&lon=10');
    tooltip.brokenLat = 10;
    render(<App />);
    await screen.findByText(/Couldn’t open this estimate/);

    fireEvent.click(screen.getByTestId('map'));
    expect((await screen.findByTestId('estimate')).textContent).toBe('5');

    cleanup();
    window.history.replaceState(null, '', '/?month=1&lat=10&lon=10');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByText(/Couldn’t open this estimate/)).toBeNull();
    expect(new URLSearchParams(window.location.search).has('lat')).toBe(false);
  });

  it('lets a failed About page be dismissed from the keyboard', async () => {
    render(<App />);
    await screen.findByTestId('map');
    const opener = screen.getByRole('button', { name: 'About SunnyD' });
    opener.focus();
    fireEvent.click(opener);

    fireEvent.click(await screen.findByText(/Couldn’t open this page/));
    const close = await screen.findByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    close.blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(screen.queryByText(/Couldn’t open this page/)).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('App while data loads', () => {
  it('shows the controls and map before the first month arrives', async () => {
    let arrive = () => {};
    grids.loadMonth.mockImplementation((m: number) => new Promise<void>((resolve) => {
      arrive = () => { grids.ready.add(m); resolve(); };
    }));
    render(<App />);

    expect((await screen.findByTestId('map')).textContent).toBe('');
    expect(screen.getByText(/Loading sun data/)).toBeTruthy();
    expect(screen.getByRole('combobox')).toBeTruthy();

    await waitFor(() => expect(grids.loadMonth).toHaveBeenCalled());
    await act(async () => arrive());
    expect(screen.getByTestId('map').textContent).toBe('1');
    expect(screen.queryByText(/Loading sun data/)).toBeNull();
  });

  it('says a place chosen early will open, then opens it', async () => {
    let arrive = () => {};
    grids.loadMonth.mockImplementation((m: number) => new Promise<void>((resolve) => {
      arrive = () => { grids.ready.add(m); resolve(); };
    }));
    render(<App />);
    fireEvent.click(await screen.findByTestId('map'));
    expect(screen.getByText(/Your estimate will open when it arrives/)).toBeTruthy();

    await waitFor(() => expect(grids.loadMonth).toHaveBeenCalled());
    await act(async () => arrive());
    expect(await screen.findByTestId('estimate')).toBeTruthy();
  });

  it.each([
    ['the first month', () => grids.loadMonth.mockRejectedValue(new TypeError('Failed to fetch')), /Couldn’t load the sun data/],
    ['the map', () => { map.broken = true; }, /map can’t be shown/],
  ])('keeps a location request when %s fails', async (_name, fail, message) => {
    const getCurrentPosition = vi.fn();
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
    fail();
    render(<App />);
    fireEvent.click(screen.getByText('Use my location'));
    await screen.findByText(message);
    expect(screen.queryByRole('button', { name: /location/ })).toBeNull();

    act(() => getCurrentPosition.mock.calls[0][0]({ coords: { latitude: 51.5, longitude: -0.12 } }));

    expect(window.location.search).toContain('lat=51.5&lon=-0.12');
    Reflect.deleteProperty(navigator, 'geolocation');
  });

  it('shows one error when the map and the first month both fail', async () => {
    map.broken = true;
    grids.loadMonth.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<App />);

    await screen.findByText(/map or the sun data for January/);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('downloads only the month a slider drag ends on', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('map').textContent).toBe('1'));
    grids.loadMonth.mockClear();

    const slider = screen.getByLabelText(/^Month/);
    for (const m of ['4', '5', '6', '7']) fireEvent.change(slider, { target: { value: m } });

    await waitFor(() => expect(screen.getByTestId('map').textContent).toBe('7'));
    expect(new Set(grids.loadMonth.mock.calls.map(([m]) => m))).toEqual(new Set([7]));
  });
});
