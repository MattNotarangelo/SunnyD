import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AboutFailure } from "./components/AboutFailure";
import { ControlPanel } from "./components/ControlPanel";
import { FirstLoadNotice } from "./components/FirstLoadNotice";
import { FirstVisitHint } from "./components/FirstVisitHint";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LoadFailure } from "./components/LoadFailure";
import { LoadingProgress } from "./components/LoadingProgress";
import { MapNotice } from "./components/MapNotice";
import type { FocusTarget } from "./components/MapView";
import { SearchBox } from "./components/SearchBox";
import { useAppState } from "./hooks/useAppState";
import { useMethodology } from "./hooks/useMethodology";
import { MonthStepper } from "./components/MonthStepper";
import { CompactLegend } from "./components/CompactLegend";
import { setColorPalette } from "./model/colorScale";
import { MONTH_NAMES } from "./model/months";
import { MONTH_SETTLE_MS, loadMonth, monthReady, prefetchAllMonths, subscribeToGrids } from "./model/gridData";
import type { ModelParams } from "./types";

interface ClickState {
  lat: number;
  lon: number;
  label?: string | null;
  /** Chosen with the first-visit button, which unmounts and drops keyboard focus. */
  fromHint?: boolean;
}

const SEEN_POINT_KEY = "sunnyd_seen_point";

function readSeenPoint(): boolean {
  try {
    return localStorage.getItem(SEEN_POINT_KEY) === "1";
  } catch {
    return false;
  }
}

// Split out so the controls and the grid download don't wait for MapLibre
const MapView = lazy(() =>
  import("./components/MapView").then((m) => ({ default: m.MapView })),
);

const Tooltip = lazy(() =>
  import("./components/Tooltip").then((m) => ({ default: m.Tooltip })),
);

const AboutModal = lazy(() =>
  import("./components/AboutModal").then((m) => ({ default: m.AboutModal })),
);

export default function App() {
  const { methodology } = useMethodology();
  const state = useAppState();
  const [click, setClickState] = useState<ClickState | null>(() =>
    state.selLat !== null && state.selLon !== null
      ? { lat: state.selLat, lon: state.selLon }
      : null,
  );
  // Center on a URL-shared point unless the URL hash already pins the viewport
  const [focus, setFocus] = useState<FocusTarget | null>(() =>
    state.selLat !== null && state.selLon !== null && !window.location.hash.includes("map=")
      ? { lat: state.selLat, lon: state.selLon, zoom: 4 }
      : null,
  );

  // First-visit hint until the visitor has looked at a point once
  const [seenPoint, setSeenPoint] = useState(() => readSeenPoint() || state.selLat !== null);
  const setClick = (info: ClickState | null) => {
    if (info && !seenPoint) {
      setSeenPoint(true);
      try {
        localStorage.setItem(SEEN_POINT_KEY, "1");
      } catch {
        /* ignore */
      }
    }
    setClickState(info);
    setLocateError(null);
    state.setSelected(info?.lat ?? null, info?.lon ?? null);
  };
  const [panelOpen, setPanelOpen] = useState(false);
  const [sheetHeight, setSheetHeight] = useState(0);
  const onSheetHeight = useCallback((px: number) => setSheetHeight(px), []);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [loadedMonth, setLoadedMonth] = useState<number | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const startedRef = useRef(false);
  const [retryCount, setRetryCount] = useState(0);

  // The month on the map: the chosen one, or the last one loaded until its data arrives
  // Subscribed, because the estimate card and the prefetch load grids too
  const selectedReady = useSyncExternalStore(subscribeToGrids, () => monthReady(state.month));
  const month = selectedReady ? state.month : loadedMonth;
  const paramsMonth = month ?? state.month;
  const retry = () => setRetryCount((c) => c + 1);

  // Load current month's grids, then background-prefetch the rest
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.resolve().then(() => {
      if (signal.aborted) return;
      setLoadError(false);
      if (monthReady(state.month)) setLoadedMonth(state.month);
    });
    const timer = setTimeout(async () => {
      startedRef.current = true;
      try {
        await loadMonth(state.month);
        if (!signal.aborted) setLoadedMonth(state.month);
      } catch (err) {
        console.error("Month data failed to load", err);
        if (!signal.aborted) setLoadError(true);
      }
      // Even after a failure, so stepping to another month is still quick
      void prefetchAllMonths(state.month, signal);
    }, startedRef.current ? MONTH_SETTLE_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [state.month, selectedReady, retryCount]);

  // Recover on our own when the connection comes back
  useEffect(() => {
    if (!loadError) return;
    const onOnline = () => setRetryCount((c) => c + 1);
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [loadError]);

  const modelParams: ModelParams = useMemo(
    () => {
    // Sync palette module state synchronously before render reads it
    setColorPalette(state.colorblindMode ? "colorblind" : "default");
    return {
      skinType: state.skinType,
      fCover: state.coverage,
      kSkin: methodology.fitzpatrick_table[String(state.skinType)] ?? 1,
      kMinutes: methodology.constants.K_minutes,
      encodingScale: methodology.encoding.scale,
      weatherAdjusted: state.coveragePreset === "weather_adjusted",
      month: paramsMonth,
      tempEncodingScale: methodology.encoding.temp_encoding_scale,
      tempOffset: methodology.encoding.temp_offset,
      colorPalette: state.colorblindMode ? "colorblind" : "default",
    };},
    [methodology, paramsMonth, state.coverage, state.coveragePreset, state.skinType, state.colorblindMode],
  );

  // Until there is a month to show; the controls stay usable, so one bad file can be stepped past
  const dataFailed = month === null && loadError;
  const firstLoad =
    month !== null ? null : dataFailed ? (
      <LoadFailure
        title={`Couldn’t load the sun data for ${MONTH_NAMES[state.month - 1]}`}
        message={`Check your connection and try again, or choose another month.${click ? " Your estimate will open once a month loads." : ""}`}
        onRetry={retry}
      />
    ) : (
      <FirstLoadNotice pointChosen={click !== null} />
    );

  const monthNotice =
    month === null || month === state.month ? null : loadError ? (
      <MapNotice
        message={`Couldn\u2019t load ${MONTH_NAMES[state.month - 1]}. Still showing ${MONTH_NAMES[month - 1]}.`}
        action={{ label: "Try again", onClick: retry }}
      />
    ) : (
      <MapNotice message={`Loading ${MONTH_NAMES[state.month - 1]}\u2026 Still showing ${MONTH_NAMES[month - 1]}.`} />
    );

  return (
    <div className="h-full flex relative">
      <LoadingProgress />
      {/* Top controls: settings (small screens) + search; the map's geolocate sits to the right */}
      <div className="fixed top-3 left-3 right-[4.25rem] z-30 flex gap-2 md:left-[21.5rem] md:right-auto md:w-72">
        <button
          onClick={() => setPanelOpen(true)}
          aria-label="Settings"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line bg-surface/95 text-amber-400 shadow-lg md:hidden"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-6 w-6"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </button>
        <SearchBox
          onSelect={(r) => {
            setClick({ lat: r.lat, lon: r.lon, label: r.label });
            setFocus({ lat: r.lat, lon: r.lon, zoom: 5 });
          }}
        />
      </div>

      {/* Small screens: month and map key live on the map, not only in the drawer */}
      <div className="fixed top-[4.25rem] left-3 right-3 z-10 flex items-stretch gap-2 md:hidden">
        <MonthStepper month={state.month} onChange={state.setMonth} />
        <CompactLegend colorblindMode={state.colorblindMode} />
      </div>

      {/* Below the month row on small screens, below search on larger ones. An open estimate can
          cover this, so it carries the month notice itself. */}
      <div
        role="status"
        className={`fixed top-[7.5rem] left-3 right-3 flex flex-col gap-2 md:top-16 md:left-[21.5rem] md:right-auto md:w-72 ${
          // Over a fully expanded estimate, but only while it can be dismissed: it may cover the sheet's Close
          locateError ? "z-25" : "z-10"
        }`}
      >
        {!click && monthNotice}
        {locateError && (
          <MapNotice message={locateError} action={{ label: "Dismiss", onClick: () => setLocateError(null) }} />
        )}
      </div>

      <ControlPanel
        methodology={methodology}
        month={state.month}
        skinType={state.skinType}
        coverage={state.coverage}
        coveragePreset={state.coveragePreset}
        colorblindMode={state.colorblindMode}
        setMonth={state.setMonth}
        setSkinType={state.setSkinType}
        setCoverage={state.setCoverage}
        setColorblindMode={state.setColorblindMode}
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        onAbout={() => setAboutOpen(true)}
      />
      <ErrorBoundary
        onError={() => setMapFailed(true)}
        fallback={
          <div className="flex flex-1 flex-col items-center justify-center-safe gap-6 overflow-y-auto bg-surface px-6 pt-[7.5rem] pb-6 md:pt-16">
            {dataFailed ? (
              <LoadFailure
                title={`Couldn’t load the map or the sun data for ${MONTH_NAMES[state.month - 1]}`}
                message="Check your connection, then reload. Your place and settings are kept."
              />
            ) : (
              <>
                <LoadFailure
                  title="The map can’t be shown"
                  message="Check your connection and reload. If that doesn’t help, WebGL may be turned off or unsupported in this browser. You can still search for a place to see your number."
                />
                {firstLoad}
              </>
            )}
          </div>
        }
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center bg-surface">
              {!firstLoad && <p className="text-sm text-ink-muted" role="status">Loading map&hellip;</p>}
            </div>
          }
        >
          <MapView
            month={month}
            modelParams={modelParams}
            onMapClick={(info) => setClick(info)}
            onLocateError={setLocateError}
            focus={focus}
            selected={click}
            bottomInset={sheetHeight}
          />
        </Suspense>
        {firstLoad && (
          <div className="pointer-events-none fixed inset-x-0 top-[7.5rem] bottom-0 z-[5] flex items-center justify-center px-6 py-2 md:top-16 md:left-80 [@media(max-height:500px)]:items-start">
            {dataFailed ? (
              <div className="pointer-events-auto rounded-xl border border-line bg-surface p-6 shadow-lg">{firstLoad}</div>
            ) : (
              firstLoad
            )}
          </div>
        )}
      </ErrorBoundary>
      {!click && !seenPoint && (
        <FirstVisitHint
          hidden={mapFailed || dataFailed}
          onLocated={(point) => {
            setClick({ ...point, fromHint: true });
            setFocus({ ...point, zoom: 5 });
          }}
        />
      )}
      {click && month !== null && (
        <ErrorBoundary
          resetKey={JSON.stringify([click.lat, click.lon, month, modelParams])}
          fallback={
            <div className="fixed inset-x-0 bottom-0 z-20 flex flex-col items-center gap-3 rounded-t-2xl border-t border-line bg-surface p-4 md:absolute md:inset-x-auto md:bottom-4 md:left-[21rem] md:w-80 md:rounded-lg md:border">
              {monthNotice}
              <LoadFailure
                title="Couldn’t open this estimate"
                message="Check your connection, then reload. Your place and settings are kept."
                onClose={() => setClick(null)}
              />
            </div>
          }
        >
          <Suspense fallback={null}>
            <Tooltip
              lat={click.lat}
              lon={click.lon}
              label={click.label}
              focusOnOpen={click.fromHint}
              month={month}
              chosenMonth={state.month}
              monthNotice={monthNotice}
              modelParams={modelParams}
              coveragePreset={state.coveragePreset}
              skinTypeChosen={state.skinTypeChosen}
              onSkinType={state.setSkinType}
              onSheetHeight={onSheetHeight}
              onSelectMonth={state.setMonth}
              shareUrl={() => state.shareUrl(month)}
              onClose={() => setClick(null)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Buy Me a Coffee */}
      <a
        href="https://www.buymeacoffee.com/mattnotarangelo"
        target="_blank"
        rel="noopener noreferrer"
        className={`fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 z-10 md:left-[21.5rem] ${click ? "hidden" : ""}`}
      >
        <img
          src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png"
          alt="Buy Me A Coffee"
          className="h-[40px] w-auto rounded-lg shadow-lg hover:opacity-90 transition-opacity"
        />
      </a>

      {aboutOpen && (
        <ErrorBoundary
          fallback={<AboutFailure onClose={() => setAboutOpen(false)} />}
        >
          <Suspense fallback={null}>
            <AboutModal onClose={() => setAboutOpen(false)} modelVersion={methodology.model_version} />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}
