import { useEffect, useState } from "react";

const SLOW_AFTER_MS = 8000;

/** Shown over the map until the first month arrives. */
export function FirstLoadNotice({ pointChosen }: { pointChosen: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="flex max-w-xs items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-lg">
      <div className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
      <p className="text-sm text-ink" role="status">
        Loading sun data&hellip;
        {pointChosen && " Your estimate will open when it arrives."}
        {slow && " Your connection looks slow. The first month is about 1 MB."}
      </p>
    </div>
  );
}
