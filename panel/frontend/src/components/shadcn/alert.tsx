import type { ReactNode } from 'react';
import { CircleAlert, TriangleAlert } from 'lucide-react';

import { cn } from './cn';

const TONE = {
  warning: 'tw:border-warning/30 tw:bg-warning/10 tw:text-warning',
  destructive: 'tw:border-destructive/30 tw:bg-destructive/10 tw:text-destructive',
} as const;

export function Alert({
  tone,
  title,
  action,
  className,
  children,
}: {
  tone: keyof typeof TONE;
  title: ReactNode;
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const Icon = tone === 'warning' ? TriangleAlert : CircleAlert;
  return (
    <div
      role="alert"
      data-slot="alert"
      className={cn(
        'tw:flex tw:flex-wrap tw:items-start tw:gap-2.5 tw:rounded-lg tw:border tw:px-4 tw:py-3 tw:text-sm',
        TONE[tone],
        className,
      )}
    >
      <Icon aria-hidden className="tw:size-4 tw:shrink-0 tw:translate-y-0.5" />
      <div data-slot="alert-body" className="tw:min-w-0 tw:flex-1 tw:basis-56">
        <div data-slot="alert-title" className="tw:font-medium">
          {title}
        </div>
        {children && (
          <div data-slot="alert-description" className="tw:text-foreground">
            {children}
          </div>
        )}
      </div>
      {action}
    </div>
  );
}
