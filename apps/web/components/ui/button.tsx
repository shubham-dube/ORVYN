'use client';

import { motion, type HTMLMotionProps } from 'motion/react';
import { forwardRef } from 'react';
import { cn } from '@/lib/cn';
import { spring } from '@/lib/motion';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const variants: Record<Variant, string> = {
  primary: 'flood hover:opacity-90',
  secondary: 'border border-orv-edge bg-orv-card text-orv-text hover:bg-orv-chip',
  ghost: 'bg-transparent text-orv-text hover:bg-orv-chip',
  danger: 'bg-transparent text-orv-danger border border-current/30 hover:bg-orv-chip',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 px-2.5 text-[13px] rounded-orv-sm gap-1.5',
  md: 'h-9 px-3.5 text-[14px] rounded-orv-md gap-2',
  lg: 'h-11 px-4 text-[15px] rounded-orv-md gap-2',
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
      whileTap={{ scale: 0.96 }}
      transition={spring.snappy}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap font-semibold transition-[background,opacity,box-shadow] disabled:cursor-not-allowed disabled:opacity-55',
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
