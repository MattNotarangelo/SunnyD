import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { LoadingProgress } from './LoadingProgress.tsx';

type Report = (loaded: number, total: number, pending: number) => void;
const grids = vi.hoisted(() => ({ report: null as Report | null }));
vi.mock('../model/gridData', () => ({
  setProgressCallback: (cb: Report | null) => { grids.report = cb; },
}));

const report: Report = (...args) => act(() => grids.report!(...args));
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const bar = () => screen.queryByRole('progressbar');

beforeEach(() => {
  vi.useFakeTimers();
  render(<LoadingProgress />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('LoadingProgress', () => {
  it('shows while grids are pending and hides once they settle, even if some failed', () => {
    expect(bar()).toBeNull();
    report(4, 24, 20);
    expect(bar()?.getAttribute('aria-valuenow')).toBe('4');

    report(20, 24, 0);
    wait(600);

    expect(bar()).toBeNull();
  });

  it('stays when loading resumes before it hides', () => {
    report(2, 24, 0);
    wait(300);
    report(2, 24, 22);
    wait(600);

    expect(bar()).not.toBeNull();
  });
});
