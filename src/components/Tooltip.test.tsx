import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { Tooltip } from './Tooltip.tsx';
import { getEstimate } from '../api/estimate.ts';
import type { EstimateResponse, ModelParams } from '../types.ts';

vi.mock('../api/estimate.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/estimate.ts')>()),
  getEstimate: vi.fn(),
  getMonthlyProfile: () => new Promise(() => {}),
}));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function answerFor(minutes: number) {
  // With a unit dose, multiplier and cover, K_minutes is the answer
  vi.mocked(getEstimate).mockReturnValue({
    intermediate: { H_D_month: 1000, temperature: null },
    constants_used: { K_minutes: minutes, k_skin: 1, f_cover: 1 },
  } as EstimateResponse);
  render(
    <Tooltip
      lat={0}
      lon={0}
      label="Somewhere"
      month={7}
      modelParams={{ skinType: 2, fCover: 1, weatherAdjusted: false } as ModelParams}
      coveragePreset={null}
      skinTypeChosen
      onClose={() => {}}
    />,
  );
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
