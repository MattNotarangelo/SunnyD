interface Props {
  message: string;
  action?: { label: string; onClick: () => void };
}

/** Status message on the map surface, under the top controls. */
export function MapNotice({ message, action }: Props) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-surface/95 pl-3 text-sm text-ink shadow-lg">
      <p className="min-w-0 flex-1 py-2">{message}</p>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="min-h-11 shrink-0 px-3 text-amber-300 underline underline-offset-2 hover:text-amber-200"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
