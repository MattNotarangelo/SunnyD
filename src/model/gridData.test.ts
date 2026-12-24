import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

const grid = () => {
  const buf = new ArrayBuffer(20 + 2 * 2 * 2);
  const view = new DataView(buf);
  view.setUint16(0, 2, true);
  view.setUint16(2, 2, true);
  return buf;
};

const load = async () => {
  vi.resetModules();
  return import('./gridData.ts');
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('grid loading', () => {
  it('rejects an HTML page served in place of a grid', async () => {
    vi.stubGlobal('fetch', async () => new Response('<!doctype html><title>SunnyD</title>'));
    const { loadMonth, monthReady } = await load();

    await expect(loadMonth(1)).rejects.toThrow(/invalid/);
    expect(monthReady(1)).toBe(false);
  });

  it('rejects a response too short to hold a header', async () => {
    vi.stubGlobal('fetch', async () => new Response(''));
    const { loadMonth } = await load();

    await expect(loadMonth(1)).rejects.toThrow(/invalid/);
  });

  it('retries Safari\'s network error', async () => {
    const fetch = vi.fn(async () => new Response(grid()));
    fetch.mockRejectedValueOnce(new TypeError('Load failed'));
    vi.stubGlobal('fetch', fetch);
    const { loadMonth, monthReady } = await load();

    const done = loadMonth(1);
    await vi.runAllTimersAsync();
    await done;

    expect(monthReady(1)).toBe(true);
  });

  it('reports nothing pending once a failed prefetch settles', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    const { prefetchAllMonths, setProgressCallback } = await load();
    const progress = vi.fn();
    setProgressCallback(progress);

    prefetchAllMonths();
    expect(progress).toHaveBeenLastCalledWith(0, 24, 24);
    await vi.runAllTimersAsync();

    expect(progress).toHaveBeenLastCalledWith(0, 24, 0);
  });
});
