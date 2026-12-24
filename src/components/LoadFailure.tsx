import type { Ref } from "react";

interface Props {
  title: string;
  message: string;
  /** Defaults to reloading the page; place and settings survive in the URL. */
  onRetry?: () => void;
  /** Adds a Close button. */
  onClose?: () => void;
  closeRef?: Ref<HTMLButtonElement>;
}

export function LoadFailure({ title, message, onRetry, onClose, closeRef }: Props) {
  return (
    <div className="max-w-sm text-center" role="alert">
      <p className="text-lg font-semibold text-ink">{title}</p>
      <p className="text-sm mt-2 text-ink-muted">{message}</p>
      <button
        type="button"
        onClick={onRetry ?? (() => window.location.reload())}
        className="mt-4 min-h-11 px-4 py-2 bg-amber-500 text-surface rounded hover:bg-amber-400 text-sm font-medium"
      >
        {onRetry ? "Try again" : "Reload"}
      </button>
      {onClose && (
        <button
          type="button"
          ref={closeRef}
          onClick={onClose}
          className="mt-4 ml-2 min-h-11 px-4 py-2 rounded text-sm text-ink-muted hover:text-ink"
        >
          Close
        </button>
      )}
    </div>
  );
}
