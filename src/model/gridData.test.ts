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

  it.each([408, 429, 503])('retries a temporary %i', async (status) => {
    const fetch = vi.fn(async () => new Response(grid()));
    fetch.mockResolvedValueOnce(new Response('', { status }));
    vi.stubGlobal('fetch', fetch);
    const { loadMonth, monthReady } = await load();

    const done = loadMonth(1);
    await vi.runAllTimersAsync();
    await done;

    expect(monthReady(1)).toBe(true);
  });

  it('fails a download that stops sending data', async () => {
    vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
    const { loadMonth } = await load();

    const failed = expect(loadMonth(1)).rejects.toThrow(/stalled/);
    await vi.advanceTimersByTimeAsync(60_000);
    await failed;
  });

  it('retries a grid that hangs part-way while others keep arriving', async () => {
    const attempts: string[] = [];
    vi.stubGlobal('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
      attempts.push(url);
      let timer: ReturnType<typeof setInterval>;
      return new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => {
            clearInterval(timer);
            controller.error(signal.reason);
          });
          controller.enqueue(new Uint8Array(1));
          if (!url.includes('uv_1')) timer = setInterval(() => controller.enqueue(new Uint8Array(1)), 5000);
        },
      }));
    });
    const { loadMonth } = await load();

    void loadMonth(1).catch(() => {});
    await vi.advanceTimersByTimeAsync(50_000);
    expect(attempts.filter((u) => u.includes('uv_1'))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);

    expect(attempts.filter((u) => u.includes('uv_1'))).toHaveLength(2);
    expect(attempts.filter((u) => u.includes('temp_1'))).toHaveLength(1);
  });

  it('does not count time asleep as a stall', async () => {
    const aborted = vi.fn();
    vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) => {
      signal.addEventListener('abort', aborted);
      return new Promise(() => {});
    });
    const { loadMonth } = await load();

    void loadMonth(1);
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(2000);

    expect(aborted).not.toHaveBeenCalled();
  });

  it('lets a slow download finish while data keeps arriving', async () => {
    const bytes = new Uint8Array(grid());
    vi.stubGlobal('fetch', async (_url: string, { signal }: { signal: AbortSignal }) => new Response(new ReadableStream({
      async start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason));
        for (const byte of bytes) {
          await new Promise((resolve) => setTimeout(resolve, 5000));
          controller.enqueue(new Uint8Array([byte]));
        }
        controller.close();
      },
    })));
    const { loadMonth, monthReady } = await load();

    const done = loadMonth(1);
    await vi.advanceTimersByTimeAsync(bytes.length * 5000);
    await done;

    expect(monthReady(1)).toBe(true);
  });

  it('reports nothing pending once a failed prefetch settles', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    const { prefetchAllMonths, setProgressCallback } = await load();
    const progress = vi.fn();
    setProgressCallback(progress);

    void prefetchAllMonths(1, new AbortController().signal);
    expect(progress).toHaveBeenLastCalledWith(0, 24, 2);
    await vi.runAllTimersAsync();

    expect(progress).toHaveBeenLastCalledWith(0, 24, 0);
  });

  describe('loading the rest of the year', () => {
    let months: number[];
    let open: number;
    let maxOpen: number;
    const stubFetch = (missing?: number) => {
      months = [];
      open = maxOpen = 0;
      vi.stubGlobal('fetch', async (url: string) => {
        const month = Number(url.match(/_(\d+)\.bin/)![1]);
        if (url.includes('uv_')) months.push(month);
        maxOpen = Math.max(maxOpen, ++open);
        await new Promise((r) => setTimeout(r, 10));
        open--;
        return month === missing ? new Response('', { status: 404 }) : new Response(grid());
      });
    };
    const { signal } = new AbortController();

    it('goes one month at a time, nearest first, sharing downloads with the year view', async () => {
      stubFetch();
      const { loadMonth, prefetchAllMonths, loadAllMonths, allMonthsReady } = await load();

      const done = loadMonth(12).then(() => Promise.all([prefetchAllMonths(12, signal), loadAllMonths(12, signal)]));
      await vi.runAllTimersAsync();
      await done;

      expect(months).toEqual([12, 1, 11, 2, 10, 3, 9, 4, 8, 5, 7, 6]);
      expect(maxOpen).toBe(2); // one month = UV + temperature
      expect(allMonthsReady()).toBe(true);
    });

    it('carries on past a month that fails, without retrying the one that was chosen', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      stubFetch(7);
      const { prefetchAllMonths, monthReady } = await load();

      const done = prefetchAllMonths(6, signal);
      await vi.runAllTimersAsync();
      await done;

      expect(months).not.toContain(6);
      expect(monthReady(7)).toBe(false);
      expect([1, 2, 3, 4, 5, 8, 9, 10, 11, 12].every(monthReady)).toBe(true);
    });

    it('starts no more months once the visitor picks another', async () => {
      stubFetch();
      const { prefetchAllMonths, loadAllMonths } = await load();
      const controller = new AbortController();

      const prefetch = prefetchAllMonths(1, controller.signal);
      const yearView = expect(loadAllMonths(5, controller.signal)).rejects.toThrow();
      controller.abort();
      await vi.runAllTimersAsync();
      await Promise.all([prefetch, yearView]);

      expect(months).toEqual([2]);
    });
  });
});
