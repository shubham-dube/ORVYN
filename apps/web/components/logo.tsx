import { cn } from '@/lib/cn';

/*
 * The Notch mark (ADR-0020): an "o" with a gap at the top right where a small square waits.
 * Drawn inline so it follows the theme: the ring is `currentColor`, the dot a token colour.
 * The same geometry as brand/build.mjs (ring r 0.33, stroke 0.15, gap -70°..-20°, dot 1.5 x stroke).
 */
const S = 48;
const SW = S * 0.15;
const R = S * 0.33;
const C = S / 2;
const at = (deg: number, r = R) => {
  const a = (deg * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
};
const [X0, Y0] = at(-20);
const [X1, Y1] = at(-70);
const [DX, DY] = at(-45, R + SW * 0.35);
const RING = `M${X0.toFixed(2)} ${Y0.toFixed(2)} A${R} ${R} 0 1 1 ${X1.toFixed(2)} ${Y1.toFixed(2)}`;

/**
 * `glyph` (the default look) draws the ring in the text colour; without it the mark sits on an ink tile like the
 * app icon. `dot` is false to hide the square, or a CSS colour; `badge` turns the square into an unread badge.
 */
export function Logo({
  size = 28,
  glyph = false,
  dot = true,
  badge = false,
  className,
  title,
}: {
  size?: number;
  glyph?: boolean;
  dot?: boolean | string;
  badge?: boolean;
  className?: string;
  title?: string;
}) {
  const dotColour =
    typeof dot === 'string' ? dot : badge || glyph ? 'var(--orv-ipo-fill)' : 'var(--orv-money-fill)';
  const mark = (
    <>
      <path d={RING} fill="none" stroke="currentColor" strokeWidth={SW} strokeLinecap="round" />
      {dot ? (
        <rect
          x={DX - SW * 0.75}
          y={DY - SW * 0.75}
          width={SW * 1.5}
          height={SW * 1.5}
          rx={SW * 0.35}
          fill={dotColour}
        />
      ) : null}
    </>
  );
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${S} ${S}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn('shrink-0 select-none', !glyph && 'text-orv-ink-on', className)}
    >
      {glyph ? (
        mark
      ) : (
        <>
          <rect width={S} height={S} rx={S * 0.24} fill="var(--orv-ink)" />
          <g transform={`translate(${S * 0.11} ${S * 0.11}) scale(0.78)`}>{mark}</g>
        </>
      )}
    </svg>
  );
}

/** Mark + the word, for headers. */
export function Wordmark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <Logo size={size} glyph />
      <span
        className="font-[780] lowercase leading-none tracking-[-0.035em]"
        style={{ fontSize: size * 0.82, fontStretch: '112%' }}
      >
        orvyn
      </span>
    </span>
  );
}

/** Loading: the Notch ring turning, the square staying put. For waits longer than a moment; use skeletons first. */
export function Loader({
  size = 20,
  className,
  label,
}: {
  size?: number;
  className?: string;
  label?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${S} ${S}`}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('shrink-0', className)}
    >
      <g style={{ transformOrigin: 'center', animation: 'orv-spin 0.9s linear infinite' }}>
        <path d={RING} fill="none" stroke="currentColor" strokeWidth={SW} strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** A whole-area wait (first load of a page): the mark, quietly. */
export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="grid min-h-[40vh] place-items-center text-orv-muted">
      <Loader size={28} />
    </div>
  );
}
