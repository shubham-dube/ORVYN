import { type HTMLAttributes, type Ref, useCallback } from 'react';
import { useObjectUrl } from '@/components/pc-deck';
import { onPicture, type PcArea, type PcDeck, type PcPilot } from '@/lib/pc';

/** What is on the PC now: its video when there is a straight way, else the last picture. */
export function PcPicture({
  deck,
  ref,
  ...rest
}: {
  deck: PcDeck;
  ref?: Ref<HTMLElement>;
} & HTMLAttributes<HTMLElement>) {
  const href = useObjectUrl(deck.screen);
  const { video } = deck;
  const play = useCallback(
    (el: HTMLVideoElement | null) => {
      if (el && el.srcObject !== video) el.srcObject = video;
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
    },
    [video, ref],
  );
  if (video)
    return (
      <video
        ref={play}
        autoPlay
        muted
        playsInline
        disablePictureInPicture
        aria-label="The PC’s screen, live"
        {...rest}
      />
    );
  return href ? (
    <img
      ref={ref as Ref<HTMLImageElement>}
      src={href}
      alt="The PC’s screen, live"
      draggable={false}
      {...rest}
    />
  ) : null;
}

/** The size of what is shown, as it came. */
export function pictureSize(el: HTMLElement): [number, number] {
  if (el instanceof HTMLVideoElement) return [el.videoWidth, el.videoHeight];
  if (el instanceof HTMLImageElement) return [el.naturalWidth, el.naturalHeight];
  return [0, 0];
}

/** Where Pilot is at work, over the picture; nothing when that is on a screen not shown. */
export function PilotMark({ view, area }: { view: PcPilot; area: PcArea }) {
  const step = view.steps.at(-1);
  if (!step?.at || view.status === 'done' || view.status === 'failed' || view.status === 'stopped')
    return null;
  const [x, y, w, h] = onPicture(step.at, area);
  if (x + w < 0 || y + h < 0 || x > 1 || y > 1) return null;
  return (
    <span
      aria-hidden
      data-testid="pilot-mark"
      className="pointer-events-none absolute rounded-orv-sm border-2 border-orv-accent transition-all duration-150 motion-reduce:transition-none"
      style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}
    />
  );
}
