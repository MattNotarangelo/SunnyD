import { useEffect, useState } from "react";
import { searchPlaces, type GeocodeResult } from "../api/geocode";

const DEBOUNCE_MS = 300;
const TIMEOUT_MS = 10_000;

interface Props {
  onSelect: (result: GeocodeResult) => void;
}

export function SearchBox({ onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [status, setStatus] = useState<"loading" | "done" | "error">("done");
  const [attempt, setAttempt] = useState(0);
  const searchable = query.trim().length >= 2;

  const onChange = (value: string) => {
    setQuery(value);
    setStatus("loading");
    const long = value.trim().length >= 2;
    setOpen(long);
    if (!long) setResults([]);
  };

  const retry = () => {
    setStatus("loading");
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    if (query.trim().length < 2) return;

    let cancelled = false;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      timeout = setTimeout(
        () => controller.abort(new DOMException("Search timed out", "TimeoutError")),
        TIMEOUT_MS,
      );
      searchPlaces(query, controller.signal)
        .then((r) => {
          if (cancelled) return;
          setResults(r);
          setHighlighted(0);
          setStatus("done");
        })
        .catch(() => {
          // Not judged by error name: older browsers report our timeout as a plain AbortError
          if (cancelled) return;
          setResults([]);
          setStatus("error");
        })
        .finally(() => clearTimeout(timeout));
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [query, attempt]);

  const select = (result: GeocodeResult) => {
    setQuery("");
    setResults([]);
    setOpen(false);
    onSelect(result);
  };

  const highlight = (index: number) => {
    setHighlighted(index);
    document.getElementById(`search-option-${index}`)?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter and arrows belong to the IME while it is composing (Japanese, Chinese, Korean).
    // Safari ends composition before the confirming Enter and marks it only with keyCode 229.
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      highlight(Math.max(0, Math.min(highlighted + 1, results.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      highlight(Math.max(highlighted - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (status === "error") retry();
      // While loading, the list still belongs to the previous query
      else if (status === "done" && results[highlighted]) select(results[highlighted]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const showResults = open && results.length > 0;
  const showMessage = open && results.length === 0;

  return (
    <div className="relative min-w-0 flex-1">
      <input
        type="search"
        dir="auto"
        maxLength={200}
        value={query}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onFocus={() => setOpen(searchable)}
        placeholder="Search for a place..."
        aria-label="Search for a place"
        role="combobox"
        aria-expanded={showResults}
        aria-autocomplete="list"
        aria-controls="search-results"
        aria-activedescendant={showResults && status === "done" ? `search-option-${highlighted}` : undefined}
        className="h-11 w-full rounded-lg border border-line bg-surface/95 px-3 text-base text-ink shadow-lg placeholder-ink-muted focus:border-amber-400 md:h-10 md:text-sm"
      />
      {/* Always mounted, so screen readers announce the message when it appears */}
      <div role="status" className="absolute inset-x-0">
        {showMessage && (
          <div className="mt-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-muted shadow-xl">
            {status === "loading" && "Searching\u2026"}
            {status === "done" && "No places found. Check the spelling, or try a nearby city."}
            {status === "error" && (
              <>
                Couldn&rsquo;t search for places. Check your connection, or try just the city name.{" "}
                {/* Enter in the field does the same, so this stays out of the tab order */}
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={retry}
                  className="-my-2 py-2 pointer-coarse:py-3 text-amber-300 underline underline-offset-2 hover:text-amber-200"
                >
                  Try again
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {showResults && (
        <ul
          role="listbox"
          id="search-results"
          aria-label="Places"
          aria-busy={status === "loading"}
          className="absolute inset-x-0 mt-1 max-h-[50dvh] overflow-y-auto rounded-lg border border-line bg-surface shadow-xl"
        >
          {results.map((r, i) => (
            <li
              key={`${r.lat}:${r.lon}:${r.label}`}
              id={`search-option-${i}`}
              role="option"
              dir="auto"
              aria-selected={status === "done" && i === highlighted}
              onMouseDown={(e) => {
                e.preventDefault();
                select(r);
              }}
              onMouseEnter={() => setHighlighted(i)}
              className={`cursor-pointer break-words px-3 py-2 text-sm pointer-coarse:py-3 md:text-xs ${
                // Dimmed and unselected while they belong to the previous query, as Enter ignores them
                status === "loading" ? "text-ink-muted opacity-50" : i === highlighted ? "bg-amber-500 font-medium text-surface" : "text-ink-muted"
              }`}
            >
              {r.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
