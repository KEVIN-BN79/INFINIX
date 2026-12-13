import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';

import { cn } from './cn';

const buttonVariants = cva(
  'tw:inline-flex tw:shrink-0 tw:cursor-pointer tw:items-center tw:justify-center tw:gap-2 tw:rounded-md tw:text-sm tw:font-medium tw:whitespace-nowrap tw:transition-colors tw:outline-none tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40 tw:disabled:pointer-events-none tw:disabled:opacity-50 tw:[&_svg:not([class*=size-])]:size-4',
  {
    variants: {
      variant: {
        default: 'tw:bg-primary tw:text-primary-foreground tw:hover:bg-primary/90',
        destructive: 'tw:bg-destructive tw:text-destructive-foreground tw:hover:bg-destructive/90',
        outline:
          'tw:border tw:border-input tw:bg-card tw:text-foreground tw:hover:bg-accent tw:hover:text-accent-foreground',
        'outline-destructive':
          'tw:border tw:border-destructive/40 tw:bg-card tw:text-destructive tw:hover:bg-destructive/10',
        secondary: 'tw:bg-secondary tw:text-secondary-foreground tw:hover:bg-secondary/80',
        ghost: 'tw:text-foreground tw:hover:bg-accent tw:hover:text-accent-foreground',
        'ghost-destructive': 'tw:text-destructive tw:hover:bg-destructive/10',
      },
      size: {
        default: 'tw:h-9 tw:px-4',
        sm: 'tw:h-8 tw:px-3 tw:text-[13px]',
        icon: 'tw:size-9',
        'icon-sm': 'tw:size-8',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & { loading?: boolean };

export function Button({
  className,
  variant,
  size,
  loading = false,
  disabled,
  type = 'button',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      data-slot="button"
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading && <LoaderCircle aria-hidden className="tw:animate-spin" />}
      {children}
    </button>
  );
}
