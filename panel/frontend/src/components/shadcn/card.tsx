import type { ComponentProps, ReactNode } from 'react';

import { cn } from './cn';

export function Card({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card"
      className={cn(
        'tw:min-w-0 tw:rounded-xl tw:border tw:border-border tw:bg-card tw:text-card-foreground tw:shadow-xs',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  title,
  description,
  action,
}: {
  className?: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        'tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-3 tw:border-b tw:border-border tw:px-5 tw:py-3.5',
        className,
      )}
    >
      <div data-slot="card-heading" className="tw:min-w-0">
        <h2
          data-slot="card-title"
          className="tw:flex tw:items-center tw:gap-2 tw:text-[15px] tw:leading-6 tw:font-semibold tw:text-foreground"
        >
          {title}
        </h2>
        {description && (
          <p data-slot="card-description" className="tw:text-[13px] tw:text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action && (
        <div data-slot="card-action" className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
          {action}
        </div>
      )}
    </div>
  );
}

export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('tw:p-5', className)} {...props} />;
}
