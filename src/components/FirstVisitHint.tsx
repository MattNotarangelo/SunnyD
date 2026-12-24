import { useEffect, useEffectEvent, useState } from "react";
import { LOCATE_TIMEOUT_MS, approximatePosition, locateErrorMessage } from "../model/location";

interface Props {
  /** Out of sight but still mounted, so a location already asked for isn't dropped. */
  hidden: boolean;
  onLocated: (point: { lat: number; lon: number }) => void;
}

/**
 * First-visit prompt: gets the visitor to a place. The map behind it stays usable.
 * Unmounts once a place is chosen, which also drops any location still pending.
 */
export function FirstVisitHint({ hidden, onLocated }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const locating = attempt > 0 && !error;
  const located = useEffectEvent(onLocated);

  // One request per attempt. Giving up only changes the message: a late "Allow" still
  // counts, unless the visitor has retried or chosen a place (unmount) since.
  useEffect(() => {
    if (attempt === 0) return;
    let active = true;
    const fail = (err?: GeolocationPositionError) => {
      window.clearTimeout(timer);
      if (active) setError(locateErrorMessage(err?.code));
    };
    // The browser's timeout doesn't cover a permission prompt left unanswered
    const timer = window.setTimeout(() => fail(), LOCATE_TIMEOUT_MS);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (active) located(approximatePosition(pos));
      },
      fail,
      { timeout: LOCATE_TIMEOUT_MS },
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  const locate = () => {
    if (locating) return;
    if (!navigator.geolocation) {
      setError("This browser can\u2019t share your location. Search for a place instead.");
      return;
    }
    setError(null);
    setAttempt((n) => n + 1);
  };

  return (
    <div hidden={hidden} className="pointer-events-none fixed inset-x-4 bottom-20 z-10 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-xl border border-line bg-surface/95 px-4 py-3 text-center shadow-lg md:absolute md:left-80 md:right-0 md:max-w-md">
      <p className="text-sm font-semibold text-amber-400 md:hidden">SunnyD: how long in the sun for your daily vitamin D?</p>
      <p className="text-sm text-balance text-ink">Tap anywhere on the map, or search a place, to see your number.</p>
      <button
        type="button"
        onClick={locate}
        aria-disabled={locating}
        className="pointer-events-auto mt-2.5 min-h-11 rounded-md bg-amber-500 px-4 text-sm font-medium text-surface hover:bg-amber-400 aria-disabled:cursor-progress"
      >
        {locating ? "Finding your location\u2026" : "Use my location"}
      </button>
      <p role="status" className="text-sm text-balance text-ink-muted">
        {error && <span className="mt-2 block">{error}</span>}
      </p>
    </div>
  );
}
