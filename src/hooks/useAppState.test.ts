import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAppState } from './useAppState.ts';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('useAppState selected point', () => {
  it('defaults to no selected point', () => {
    const { result } = renderHook(() => useAppState());

    expect(result.current.selLat).toBeNull();
    expect(result.current.selLon).toBeNull();
  });

  it('restores a selected point from the URL', () => {
    window.history.replaceState(null, '', '/?lat=45.5&lon=-120.25');

    const { result } = renderHook(() => useAppState());

    expect(result.current.selLat).toBe(45.5);
    expect(result.current.selLon).toBe(-120.25);
  });

  it('ignores out-of-range coordinates', () => {
    window.history.replaceState(null, '', '/?lat=95&lon=200');

    const { result } = renderHook(() => useAppState());

    expect(result.current.selLat).toBeNull();
    expect(result.current.selLon).toBeNull();
  });

  it('writes the selected point to the URL', () => {
    const { result } = renderHook(() => useAppState());

    act(() => result.current.setSelected(-33.89, 151.27));

    const p = new URLSearchParams(window.location.search);
    expect(p.get('lat')).toBe('-33.89');
    expect(p.get('lon')).toBe('151.27');
  });

  it('removes the selected point from the URL when cleared', () => {
    window.history.replaceState(null, '', '/?lat=45&lon=10');
    const { result } = renderHook(() => useAppState());

    act(() => result.current.setSelected(null, null));

    const p = new URLSearchParams(window.location.search);
    expect(p.get('lat')).toBeNull();
    expect(p.get('lon')).toBeNull();
  });

  it('preserves the location hash when persisting state', () => {
    window.history.replaceState(null, '', '/#map=4/45/10');
    const { result } = renderHook(() => useAppState());

    act(() => result.current.setMonth(7));

    expect(window.location.hash).toBe('#map=4/45/10');
    expect(new URLSearchParams(window.location.search).get('month')).toBe('7');
  });

  it('does not persist the selected point to localStorage', () => {
    const { result } = renderHook(() => useAppState());

    act(() => result.current.setSelected(-33.89, 151.27));

    const stored = JSON.parse(localStorage.getItem('sunnyd_state') ?? '{}');
    expect(stored.selLat).toBeUndefined();
    expect(stored.selLon).toBeUndefined();
  });
});

describe('useAppState skin type from shared links', () => {
  it('keeps the visitor\'s saved skin type over the link\'s', () => {
    localStorage.setItem('sunnyd_state', JSON.stringify({ skinType: 6 }));
    window.history.replaceState(null, '', '/?skin=2&month=3&lat=59.9&lon=10.7');

    const { result } = renderHook(() => useAppState());

    expect(result.current.skinType).toBe(6);
    // The rest of the shared context still applies
    expect(result.current.month).toBe(3);
    expect(result.current.selLat).toBe(59.9);
  });

  it('uses the link\'s skin type for a first-time visitor', () => {
    window.history.replaceState(null, '', '/?skin=5');

    const { result } = renderHook(() => useAppState());

    expect(result.current.skinType).toBe(5);
  });

  it('does not overwrite the saved skin type when other settings change', () => {
    localStorage.setItem('sunnyd_state', JSON.stringify({ skinType: 6 }));
    window.history.replaceState(null, '', '/?skin=2');

    const { result } = renderHook(() => useAppState());
    act(() => result.current.setMonth(8));

    expect(JSON.parse(localStorage.getItem('sunnyd_state')!).skinType).toBe(6);
  });
});

describe('useAppState skinTypeChosen', () => {
  it('starts unchosen for a new visitor, even with a shared skin type', () => {
    window.history.replaceState(null, '', '/?skin=4');

    const { result } = renderHook(() => useAppState());

    expect(result.current.skinType).toBe(4);
    expect(result.current.skinTypeChosen).toBe(false);
  });

  it('marks the skin type chosen and persists it when the visitor picks one', () => {
    const { result } = renderHook(() => useAppState());
    act(() => result.current.setSkinType(2));

    expect(result.current.skinTypeChosen).toBe(true);
    expect(JSON.parse(localStorage.getItem('sunnyd_state')!)).toMatchObject({ skinType: 2, skinTypeChosen: true });
  });

  it('keeps a deliberately chosen default type over a shared link', () => {
    localStorage.setItem('sunnyd_state', JSON.stringify({ skinType: 2, skinTypeChosen: true }));
    window.history.replaceState(null, '', '/?skin=5');

    const { result } = renderHook(() => useAppState());

    expect(result.current.skinType).toBe(2);
  });

  it('lets a shared link override an auto-saved default from older versions', () => {
    localStorage.setItem('sunnyd_state', JSON.stringify({ skinType: 2 }));
    window.history.replaceState(null, '', '/?skin=5');

    const { result } = renderHook(() => useAppState());

    expect(result.current.skinType).toBe(5);
    expect(result.current.skinTypeChosen).toBe(false);
  });
});

describe('useAppState with damaged or partial input', () => {
  it.each(['null', '42', '{broken', '"text"'])('starts from defaults when saved state is %s', (saved) => {
    localStorage.setItem('sunnyd_state', saved);

    const { result } = renderHook(() => useAppState());

    expect(result.current.skinType).toBe(2);
    expect(result.current.coveragePreset).toBe('weather_adjusted');
  });

  it('ignores a saved skin type flag that is not a boolean', () => {
    localStorage.setItem('sunnyd_state', JSON.stringify({ skinType: 2, skinTypeChosen: 'false' }));

    const { result } = renderHook(() => useAppState());

    expect(result.current.skinTypeChosen).toBe(false);
  });

  it('treats blank parameters as missing, not zero', () => {
    window.history.replaceState(null, '', '/?lat=&lon=&cov=&skin=');

    const { result } = renderHook(() => useAppState());

    expect(result.current.selLat).toBeNull();
    expect(result.current.coverage).toBe(0.25);
    expect(result.current.skinType).toBe(2);
  });

  it('keeps custom coverage from a shared link, which carries no preset', () => {
    window.history.replaceState(null, '', '/?cov=0.4');

    const { result } = renderHook(() => useAppState());

    expect(result.current.coverage).toBe(0.4);
    expect(result.current.coveragePreset).toBeNull();
  });

  it('uses the preset\'s own coverage when a link contradicts it', () => {
    window.history.replaceState(null, '', '/?cov=0.05&preset=swimsuit');

    const { result } = renderHook(() => useAppState());

    expect(result.current.coverage).toBe(0.85);
  });

  it.each(['nonsense', 'constructor'])('treats unknown preset %s as custom coverage', (preset) => {
    window.history.replaceState(null, '', `/?cov=0.4&preset=${preset}`);

    const { result } = renderHook(() => useAppState());

    expect(result.current.coverage).toBe(0.4);
    expect(result.current.coveragePreset).toBeNull();
  });

  it('catches up after the browser refuses a URL update', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useAppState());
    const spy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
      throw new DOMException('too many calls', 'SecurityError');
    });

    act(() => result.current.setMonth(8));
    spy.mockRestore();

    expect(result.current.month).toBe(8);
    expect(new URL(result.current.shareUrl(8)).searchParams.get('month')).toBe('8');
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();
    expect(new URLSearchParams(window.location.search).get('month')).toBe('8');
  });
});
