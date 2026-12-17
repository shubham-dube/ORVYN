'use client';

import { motion, type HTMLMotionProps } from 'motion/react';
import { forwardRef } from 'react';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';

type Variant = 'primary' | 'ink' | 'secondary' | 'outline' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

/** Components board (spec 0025): one primary (accent fill) per screen; ink for a strong second; outline; ghost; danger. */
const variants: Record<Variant, string> = {
  primary: 'bg-orv-accent-fill text-orv-on-accent font-semibold hover:brightness-110',
  ink: 'bg-orv-inverse text-orv-on-inverse font-semibold hover:opacity-90',
  secondary: 'border border-orv-line-strong bg-orv-surface text-orv-text hover:bg-orv-raised',
  outline: 'border border-orv-line-strong bg-orv-surface text-orv-text hover:bg-orv-raised',
  ghost: 'bg-transparent text-orv-text hover:bg-orv-fill',
  danger: 'bg-orv-danger-soft text-orv-danger font-semibold hover:brightness-95',
};
const sizes: Record<Size, string> = {
  sm: 'h-[34px] px-3 text-[13px] rounded-orv-sm gap-1.5',
  md: 'h-10 px-4 text-[14px] rounded-orv-md gap-2',
  lg: 'h-12 px-5 text-[15px] rounded-orv-md gap-2',
};

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  children?: React.ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, disabled, className, children, ...rest },
  ref,
) {
  return (
    <motion.button
      ref={ref}
      whileTap={{ scale: 0.97 }}
      transition={spring.snappy}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-[background,opacity,filter] duration-150 disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : null}
      {children}
    </motion.button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block h-4 w-4 rounded-full border-2 border-current border-r-transparent',
        className,
      )}
      style={{ animation: 'orv-spin .7s linear infinite' }}
    />
  );
}
