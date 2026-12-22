'use client';

import { Plus } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';

/**
 * Capture (spec 0025 Navigation): the accent square that replaced the orb. In the phone dock it is 52 px, radius 17;
 * elsewhere it scales with `size`.
 */
export function CaptureButton({
  onClick,
  size = 52,
  label = 'Capture',
  className,
}: {
  onClick?(): void;
  size?: number;
  label?: string;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      onClick={onClick}
      whileTap={{ scale: 0.94 }}
      transition={spring.snappy}
      className={cn(
        'grid shrink-0 place-items-center bg-orv-accent-fill text-orv-on-accent shadow-orv-float',
        className,
      )}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.33) }}
    >
      <Plus size={Math.round(size * 0.46)} strokeWidth={2.2} aria-hidden />
    </motion.button>
  );
}

/** A quiet loading mark: the ink mark with a thin ring turning around it. */
export function LoadingMark({ size = 40, label = 'Loading' }: { size?: number; label?: string }) {
  return (
    <span
      role="status"
      aria-label={label}
      className="relative inline-grid place-items-center"
      style={{ width: size, height: size }}
    >
      <span
        aria-hidden
        className="absolute inset-0 rounded-full border-2 border-orv-line border-t-orv-accent-fill"
        style={{ animation: 'orv-spin .9s linear infinite' }}
      />
      <span aria-hidden className="size-2 rounded-full bg-orv-inverse" />
    </span>
  );
}
