import { useRef } from "react";
import { useModalFocus } from "../hooks/useModalFocus";
import { LoadFailure } from "./LoadFailure";

/** Stands in for AboutModal when its code can't be loaded. */
export function AboutFailure({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useModalFocus(closeRef, onClose);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="About SunnyD"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative rounded-xl border border-line bg-surface p-6">
        <LoadFailure
          title="Couldn’t open this page"
          message="Check your connection, then reload."
          onClose={onClose}
          closeRef={closeRef}
        />
      </div>
    </div>
  );
}
