import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react';
import { Tooltip } from './Tooltip.tsx';
import { setColorPalette } from '../model/colorScale.ts';
import { getEstimate, getMonthlyProfile } from '../api/estimate.ts';
import type { EstimateResponse, ModelParams } from '../types.ts';

vi.mock('../api/estimate.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/estimate.ts')>()),
  getEstimate: vi.fn(),
  getMonthlyProfile: vi.fn(() => new Promise(() => {})),
}));

const grids = vi.hoisted(() => ({ allReady: false, listeners: new Set<() => void>() }));
vi.mock('../model/gridData.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../model/gridData.ts')>()),
  allMonthsReady: () => grids.allReady,
  subscribeToGrids: (cb: () => void) => {
    grids.listeners.add(cb);
    return () => grids.listeners.delete(cb);
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setColorPalette('default');
  grids.allReady = false;
});

const card = (chosenMonth: number) => (
  <Tooltip
    lat={0}
    lon={0}
    label="Somewhere"
    month={7}
    chosenMonth={chosenMonth}
    modelParams={{ skinType: 2, fCover: 1, weatherAdjusted: false } as ModelParams}
    coveragePreset={null}
    skinTypeChosen
    onSkinType={() => {}}
    shareUrl={() => "https://example.test/"}
    onClose={() => {}}
  />
);

function answerFor(minutes: number) {
  // With a unit dose, multiplier and cover, K_minutes is the answer
  vi.mocked(getEstimate).mockReturnValue({
    intermediate: { H_D_month: 1000, temperature: null },
    constants_used: { K_minutes: minutes, k_skin: 1, f_cover: 1 },
  } as EstimateResponse);
  render(card(7));
  return screen.getByText('Midday sun needed').nextElementSibling?.textContent;
}

describe('Tooltip answer', () => {
  it.each([
    [0.4, '< 1 min'],
    [7, '≈ 7 min'],
    [59.4, '≈ 59 min'],
    [59.7, '≈ 1 h'],
    [90, '≈ 1 h 30 min'],
  ])('shows %s minutes as "%s"', (minutes, text) => {
    expect(answerFor(minutes)).toBe(text);
  });
});

describe('Tooltip answer colour', () => {
  it.each([
    ['default', 5, 'rgb(34, 139, 34)', 'rgb(0, 0, 0)'],
    ['default', 241, 'rgb(120, 10, 10)', 'rgb(255, 255, 255)'],
    ['colorblind', 5, 'rgb(253, 231, 37)', 'rgb(0, 0, 0)'],
    ['colorblind', 241, 'rgb(30, 0, 50)', 'rgb(255, 255, 255)'],
  ] as const)('%s palette, %s minutes: fill %s, text %s', (palette, minutes, fill, text) => {
    setColorPalette(palette);
    answerFor(minutes);
    const { style } = screen.getByText('Midday sun needed').parentElement!;
    expect([style.backgroundColor, style.color]).toEqual([fill, text]);
  });
});

describe('Tooltip year summary', () => {
  it('lists separate runs of months, keeping each range on one line', async () => {
    vi.mocked(getMonthlyProfile).mockResolvedValueOnce({
      monthly: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, minutes: i < 4 || i === 8 ? 60 : 200 })),
      supplement: { months: [5, 6, 7, 8, 10, 11, 12], label: 'May–Aug, Oct–Dec' },
    });
    answerFor(60);

    const advice = await screen.findByText(/Sun alone probably/);
    expect(advice.textContent).toContain('won’t be enough in May–Aug, Oct–Dec. Consider');
    expect(screen.getByText(/Sun is enough/).textContent).toContain('Sun is enough in Jan–Apr, Sept · best');
    expect(screen.getByText('May–Aug').className).toBe('whitespace-nowrap');
  });
});

describe('Tooltip recovery', () => {
  it('restarts the year view from a newly picked month, and stops when closed', async () => {
    vi.mocked(getMonthlyProfile).mockClear().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { rerender, unmount } = render(card(7));
    await screen.findByText(/Couldn’t load the month-by-month view/);

    rerender(card(8));
    expect(screen.queryByText(/Couldn’t load the month-by-month view/)).toBeNull();
    const [[first], [second]] = vi.mocked(getMonthlyProfile).mock.calls;
    expect([first.month, second.month]).toEqual([7, 8]);
    expect(first.signal.aborted).toBe(true);
    expect(second.signal.aborted).toBe(false);

    unmount();
    expect(second.signal.aborted).toBe(true);
  });

  it.each([
    ['the connection returns', () => window.dispatchEvent(new Event('online'))],
    ['the missing grids arrive', () => {
      grids.allReady = true;
      grids.listeners.forEach((cb) => cb());
    }],
  ])('loads the year view when %s', async (_name, recover) => {
    vi.mocked(getMonthlyProfile)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        monthly: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, minutes: 10 })),
        supplement: { months: [], label: null },
      });
    answerFor(10);
    await screen.findByText(/Couldn’t load the month-by-month view/);

    act(recover);

    expect(await screen.findByRole('button', { name: 'July: 10 min' })).toBeTruthy();
    expect(screen.queryByText(/Couldn’t load the month-by-month view/)).toBeNull();
  });

  it.each([
    ['AbortError', 'Share', 0],
    ['InvalidStateError', 'Share', 0],
    ['NotAllowedError', 'Link copied', 1],
  ])('after a share sheet %s, shows "%s"', async (name, text, copies) => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('navigator', { clipboard: { writeText }, share: () => Promise.reject(new DOMException('', name)) });
    answerFor(10);

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await act(async () => {});

    expect(screen.getByText(text)).toBeTruthy();
    expect(writeText).toHaveBeenCalledTimes(copies);
  });

  it('says when the link could not be copied', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new DOMException('', 'NotAllowedError')) } });
    answerFor(10);

    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(await screen.findByText('Couldn’t copy')).toBeTruthy();
  });
});
