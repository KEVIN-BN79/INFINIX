import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';

import { cn } from './cn';

const badgeVariants = cva(
  'tw:inline-flex tw:max-w-full tw:items-center tw:gap-1 tw:rounded-sm tw:border tw:px-2 tw:py-0.5 tw:text-xs tw:font-medium tw:whitespace-nowrap tw:[&_svg:not([class*=size-])]:size-3',
  {
    variants: {
      variant: {
        default: 'tw:border-primary/25 tw:bg-primary/10 tw:text-primary-text',
        secondary: 'tw:border-border tw:bg-secondary tw:text-secondary-foreground',
        outline: 'tw:border-border tw:text-foreground',
        success: 'tw:border-success/25 tw:bg-success/10 tw:text-success',
        warning: 'tw:border-warning/25 tw:bg-warning/10 tw:text-warning',
        destructive: 'tw:border-destructive/25 tw:bg-destructive/10 tw:text-destructive',
        info: 'tw:border-info/25 tw:bg-info/10 tw:text-info',
      },
    },
    defaultVariants: { variant: 'secondary' },
  },
);

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

export type BadgeProps = ComponentProps<'span'> & {
  variant?: BadgeVariant;
  onRemove?: () => void;
  removeLabel?: string;
};

export function Badge({
  className,
  variant,
  onRemove,
  removeLabel,
  children,
  ...props
}: BadgeProps) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props}>
      {children}
      {onRemove && (
        <button
          data-slot="badge-remove"
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="tw:-me-1 tw:inline-flex tw:cursor-pointer tw:rounded-sm tw:p-0.5 tw:opacity-70 tw:hover:opacity-100"
        >
          <X aria-hidden />
        </button>
      )}
    </span>
  );
}
