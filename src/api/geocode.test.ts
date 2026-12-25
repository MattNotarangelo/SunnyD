import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { formatPhotonFeature, formatReverseFeature, parseOpenMeteoResponse, parsePhotonResponse, searchPlaces } from './geocode.ts';

function feature(
  coordinates: unknown,
  properties: Record<string, unknown> = { name: 'Place' },
) {
  return { geometry: { coordinates }, properties };
}

describe('formatPhotonFeature', () => {
  it('joins name, city, state, and country', () => {
    const label = formatPhotonFeature(
      feature([0, 0], { name: 'Bondi Beach', city: 'Sydney', state: 'NSW', country: 'Australia' }),
    );

    expect(label).toBe('Bondi Beach, Sydney, NSW, Australia');
  });

  it('skips missing and duplicate parts', () => {
    const label = formatPhotonFeature(
      feature([0, 0], { name: 'Sydney', city: 'Sydney', country: 'Australia' }),
    );

    expect(label).toBe('Sydney, Australia');
  });

  it('returns null when nothing is usable', () => {
    expect(formatPhotonFeature(feature([0, 0], {}))).toBeNull();
    expect(formatPhotonFeature(feature([0, 0], { name: '  ' }))).toBeNull();
    expect(formatPhotonFeature(feature([0, 0], { name: 42 }))).toBeNull();
  });
});

describe('parsePhotonResponse', () => {
  it('extracts label, lat, and lon from features', () => {
    const results = parsePhotonResponse({
      features: [feature([151.27, -33.89], { name: 'Bondi Beach', country: 'Australia' })],
    });

    expect(results).toEqual([{ label: 'Bondi Beach, Australia', lat: -33.89, lon: 151.27 }]);
  });

  it('skips features with invalid or out-of-range coordinates', () => {
    const results = parsePhotonResponse({
      features: [
        feature('nonsense'),
        feature([151.27]),
        feature(['x', 'y']),
        feature([200, 0]),
        feature([0, 95]),
        feature([10, 20], { name: 'Valid' }),
      ],
    });

    expect(results).toEqual([{ label: 'Valid', lat: 20, lon: 10 }]);
  });

  it('skips features without a usable label', () => {
    const results = parsePhotonResponse({ features: [feature([10, 20], {})] });

    expect(results).toEqual([]);
  });

  it('returns empty for malformed payloads', () => {
    expect(parsePhotonResponse(null)).toEqual([]);
    expect(parsePhotonResponse({})).toEqual([]);
    expect(parsePhotonResponse({ features: 'no' })).toEqual([]);
  });

  it('caps the number of results', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      feature([10, 20], { name: `Place ${i}` }),
    );

    expect(parsePhotonResponse({ features: many })).toHaveLength(5);
  });
});

describe('formatReverseFeature', () => {
  it('names the city, region and country rather than the street', () => {
    const label = formatReverseFeature({
      properties: { name: 'Baker Street', type: 'street', city: 'London', state: 'England', country: 'United Kingdom' },
    });

    expect(label).toBe('London, England, United Kingdom');
  });

  it('uses a settlement feature\'s own name', () => {
    const label = formatReverseFeature({ properties: { name: 'Tromsø', type: 'city', country: 'Norway' } });

    expect(label).toBe('Tromsø, Norway');
  });

  it('falls back to the region when there is no settlement', () => {
    const label = formatReverseFeature({ properties: { name: 'Some Road', type: 'street', state: 'Nunavut', country: 'Canada' } });

    expect(label).toBe('Nunavut, Canada');
  });

  it('returns null for an empty feature', () => {
    expect(formatReverseFeature({ properties: {} })).toBeNull();
  });
});

describe('parseOpenMeteoResponse', () => {
  it('extracts label, lat, and lon', () => {
    const results = parseOpenMeteoResponse({
      results: [{ name: 'Munich', admin1: 'Bavaria', country: 'Germany', latitude: 48.14, longitude: 11.58 }],
    });

    expect(results).toEqual([{ label: 'Munich, Bavaria, Germany', lat: 48.14, lon: 11.58 }]);
  });

  it('returns empty when there are no results or entries are malformed', () => {
    expect(parseOpenMeteoResponse({ generationtime_ms: 1 })).toEqual([]);
    expect(parseOpenMeteoResponse(null)).toEqual([]);
    expect(parseOpenMeteoResponse({ results: [null, { name: 'Nowhere' }] })).toEqual([]);
  });
});

describe('searchPlaces', () => {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const openMeteo = () =>
    Response.json({ results: [{ name: 'Munich', country: 'Germany', latitude: 48.14, longitude: 11.58 }] });
  const munich = [{ label: 'Munich, Germany', lat: 48.14, lon: 11.58 }];
  const hang = (_url: string, init: RequestInit) =>
    new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('does not call Open-Meteo when Photon answers, even with nothing', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ features: [] }));

    expect(await searchPlaces('Munich')).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['refuses the connection', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['returns an error status', () => Promise.resolve(new Response(null, { status: 503 }))],
  ])('falls back to Open-Meteo when Photon %s', async (_, photon) => {
    fetchMock.mockImplementationOnce(photon).mockResolvedValueOnce(openMeteo());

    expect(await searchPlaces('Munich')).toEqual(munich);
    expect(fetchMock.mock.calls[1][0]).toContain('open-meteo.com');
  });

  it('falls back when Photon hangs', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(hang).mockResolvedValueOnce(openMeteo());

    const search = searchPlaces('Munich', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(4_000);

    expect(await search).toEqual(munich);
  });

  it('does not fall back when the search is cancelled', async () => {
    fetchMock.mockImplementationOnce(hang);
    const controller = new AbortController();

    const search = searchPlaces('Munich', controller.signal);
    controller.abort();

    await expect(search).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not fall back when already cancelled', async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      init.signal!.throwIfAborted();
      return openMeteo();
    });

    await expect(searchPlaces('Munich', AbortSignal.abort())).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks Open-Meteo for names in the browser language', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ja-JP');
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(openMeteo());

    await searchPlaces('パリ');

    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('language')).toBe('ja');
  });

  it('uses a slow Photon answer when the fallback finds nothing', async () => {
    vi.useFakeTimers();
    const photon = { features: [feature([-0.13, 51.5], { name: '10 Downing Street' })] };
    fetchMock
      .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(Response.json(photon)), 5_000)))
      .mockResolvedValueOnce(Response.json({}));

    const search = searchPlaces('10 Downing Street');
    await vi.advanceTimersByTimeAsync(5_000);

    expect(await search).toEqual([{ label: '10 Downing Street', lat: 51.5, lon: -0.13 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails when Photon fails and the fallback finds nothing', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(Response.json({}));

    await expect(searchPlaces('Paris France')).rejects.toThrow();
  });

  it('fails when both services fail', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(searchPlaces('Munich')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
