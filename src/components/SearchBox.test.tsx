import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react';
import { SearchBox } from './SearchBox.tsx';

const paris = {
  features: [{ geometry: { coordinates: [2.35, 48.85] }, properties: { name: 'Paris', country: 'France' } }],
};
const fetchMock = vi.fn();

const type = (value: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value } });
const enter = (init = {}) => fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter', ...init });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset().mockImplementation(async () => Response.json(paris));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SearchBox', () => {
  it('says it is searching, then lists results', async () => {
    render(<SearchBox onSelect={() => {}} />);
    type('Paris');
    expect(screen.getByRole('status').textContent).toMatch(/Searching/);

    await wait(300);

    expect(screen.getByRole('option').textContent).toBe('Paris, France');
  });

  it('does not select a stale result while a newer query is loading', async () => {
    const onSelect = vi.fn();
    render(<SearchBox onSelect={onSelect} />);
    type('Paris');
    await wait(300);

    type('Paris, Texas');
    expect(screen.getByRole('option').getAttribute('aria-selected')).toBe('false');
    enter();
    expect(onSelect).not.toHaveBeenCalled();

    await wait(300);
    enter();
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('leaves Enter to the IME while composing', async () => {
    const onSelect = vi.fn();
    render(<SearchBox onSelect={onSelect} />);
    type('パリ');
    await wait(300);

    enter({ isComposing: true });
    enter({ keyCode: 229 }); // Safari

    expect(onSelect).not.toHaveBeenCalled();
  });

  it('scrolls the highlighted result into view', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<SearchBox onSelect={() => {}} />);
    type('Paris');
    await wait(300);

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });

    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('offers a retry that keeps the query', async () => {
    // Photon, then the Open-Meteo fallback
    fetchMock.mockResolvedValueOnce(new Response('', { status: 429 }));
    fetchMock.mockResolvedValueOnce(new Response('', { status: 429 }));
    render(<SearchBox onSelect={() => {}} />);
    type('Paris');
    await wait(300);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await wait(300);

    expect(screen.getByRole('option')).toBeTruthy();
  });

  it.each(['TimeoutError', 'AbortError'])('gives up on a search that never answers (%s)', async (name) => {
    fetchMock.mockImplementation((_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('', name)))));
    render(<SearchBox onSelect={() => {}} />);
    type('Paris');

    await wait(10_300);

    expect(screen.getByRole('status').textContent).toMatch(/Couldn’t search/);
  });
});
