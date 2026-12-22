import { cn } from '@/lib/cn';

/** The ORVYN mark (a world of your own with everything in orbit); `glyph` drops the tile behind it. */
export function Logo({
  size = 28,
  glyph = false,
  className,
}: {
  size?: number;
  glyph?: boolean;
  className?: string;
}) {
  return (
    <img
      src={glyph ? '/brand/glyph.svg' : '/brand/mark.svg'}
      width={size}
      height={size}
      alt=""
      aria-hidden
      className={cn('shrink-0 select-none', className)}
      draggable={false}
    />
  );
}

/** Mark + wordmark, for headers. */
export function Wordmark({ size = 30 }: { size?: number }) {
  return (
    <span className="flex items-center gap-2.5">
      <Logo size={size} />
      <span className="text-[17px] font-semibold tracking-[0.2em]">ORVYN</span>
    </span>
  );
}

/** The Ink & Paper mark: an ink tile with a paper ring (spec 0025). Drawn from tokens, so it flips with the theme. */
export function InkMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center bg-orv-inverse', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.31) }}
    >
      <span
        className="rounded-full border-orv-on-inverse"
        style={{
          width: size * 0.375,
          height: size * 0.375,
          borderWidth: Math.max(2, Math.round(size * 0.094)),
        }}
      />
    </span>
  );
}
