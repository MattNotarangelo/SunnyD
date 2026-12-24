import { useEffect, useState } from "react";

const SLOW_AFTER_MS = 8000;

export function LoadingScreen() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="h-full flex items-center justify-center bg-surface p-6">
      <div className="max-w-xs text-center">
        <div className="w-8 h-8 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-ink-muted text-sm mt-3" role="status">
          Loading sun data&hellip;
          {slow && " Your connection looks slow. The first month is about 1 MB."}
        </p>
      </div>
    </div>
  );
}
