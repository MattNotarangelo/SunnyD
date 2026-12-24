import { SKIN_TYPES, skinTypeInfo } from "../model/skinTypes";

interface Props {
  /** What the answer currently assumes. */
  assumedType: number;
  exposure: string;
  onPick: (skinType: number) => void;
}

/**
 * Asked once, in the answer card, until the visitor picks a skin type.
 * One row of swatches on small screens, where the card opens as a peek over the map.
 * Buttons, not radios: arrowing through radios would pick on the first keypress.
 */
export function SkinTypePrompt({ assumedType, exposure, onPick }: Props) {
  return (
    <div role="group" aria-labelledby="skin-prompt-title">
      <p id="skin-prompt-title" className="text-sm font-semibold text-ink">
        Which skin is closest to yours?
      </p>
      <p className="mt-0.5 text-xs text-ink-muted">
        This answer assumes type {skinTypeInfo(assumedType).numeral}, {exposure}.
        {assumedType < 6 && <span className="max-md:hidden"> Darker skin needs longer.</span>}
      </p>
      <div className="mt-2 grid grid-cols-6 gap-1.5 md:grid-cols-2">
        {SKIN_TYPES.map((s) => (
          <button
            key={s.type}
            type="button"
            onClick={() => onPick(s.type)}
            aria-label={`Type ${s.numeral}: ${s.description}`}
            className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-md bg-control text-left text-xs leading-tight text-ink hover:bg-control-hover md:flex-row md:justify-start md:gap-2 md:px-2 md:py-1.5"
          >
            <span
              className="h-4 w-4 shrink-0 forced-color-adjust-none rounded-full ring-1 ring-white/25 md:h-5 md:w-5"
              style={{ backgroundColor: s.tone }}
              aria-hidden="true"
            />
            <span className="text-[11px] leading-none md:hidden">{s.numeral}</span>
            <span className="max-md:hidden">{s.description}</span>
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-ink-muted md:hidden" aria-hidden="true">
        <span>Always burns</span>
        <span>Never burns</span>
      </div>
    </div>
  );
}
