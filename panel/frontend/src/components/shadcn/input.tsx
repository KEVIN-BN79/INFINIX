import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { Eye, EyeOff, Search, X } from 'lucide-react';

import { cn } from './cn';

const FIELD =
  'tw:w-full tw:min-w-0 tw:rounded-md tw:border tw:border-input tw:bg-card tw:px-3 tw:text-sm tw:text-foreground tw:outline-none tw:transition-[color,box-shadow,border-color] tw:placeholder:text-muted-foreground tw:focus-visible:border-ring tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/30 tw:disabled:opacity-50 tw:aria-invalid:border-destructive';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={cn(FIELD, 'tw:h-9', className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(FIELD, 'tw:min-h-16 tw:py-2', className)}
      {...props}
    />
  );
}

/** A password box with a show/hide button. */
export function PasswordInput({
  className,
  toggleLabel,
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { toggleLabel: string }) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div data-slot="password" className="tw:relative">
      <Input type={shown ? 'text' : 'password'} className={cn('tw:pe-10', className)} {...props} />
      <button
        data-slot="password-toggle"
        type="button"
        aria-label={toggleLabel}
        aria-pressed={shown}
        onClick={() => setShown((v) => !v)}
        className="tw:absolute tw:inset-y-0 tw:end-0 tw:flex tw:w-10 tw:cursor-pointer tw:items-center tw:justify-center tw:text-muted-foreground tw:hover:text-foreground"
      >
        <Icon aria-hidden className="tw:size-4" />
      </button>
    </div>
  );
}

export function SearchInput({
  value,
  onValueChange,
  className,
  clearLabel,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & {
  value: string;
  onValueChange: (value: string) => void;
  clearLabel: string;
}) {
  return (
    <div data-slot="search" className={cn('tw:relative tw:w-64 tw:max-w-full', className)}>
      <Search
        aria-hidden
        className="tw:pointer-events-none tw:absolute tw:inset-y-0 tw:start-3 tw:my-auto tw:size-4 tw:text-muted-foreground"
      />
      <Input
        type="text"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        className="tw:px-9"
        {...props}
      />
      {value && (
        <button
          data-slot="search-clear"
          type="button"
          aria-label={clearLabel}
          onClick={() => onValueChange('')}
          className="tw:absolute tw:inset-y-0 tw:end-0 tw:flex tw:w-9 tw:cursor-pointer tw:items-center tw:justify-center tw:text-muted-foreground tw:hover:text-foreground"
        >
          <X aria-hidden className="tw:size-4" />
        </button>
      )}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  className,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div data-slot="field" className={cn('tw:flex tw:min-w-0 tw:flex-col tw:gap-1.5', className)}>
      <label data-slot="label" htmlFor={htmlFor} className="tw:text-sm tw:font-medium">
        {label}
      </label>
      {children}
      {hint && (
        <p data-slot="field-hint" className="tw:text-xs tw:text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p
          data-slot="field-error"
          id={htmlFor && `${htmlFor}-error`}
          className="tw:text-xs tw:text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
