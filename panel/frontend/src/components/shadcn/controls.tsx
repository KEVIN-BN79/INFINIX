import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import {
  Checkbox as CheckboxPrimitive,
  Progress as ProgressPrimitive,
  Select as SelectPrimitive,
  Switch as SwitchPrimitive,
  ToggleGroup as ToggleGroupPrimitive,
} from 'radix-ui';
import { Check, ChevronDown, ChevronUp, Minus } from 'lucide-react';

import { cn } from './cn';
import { Popover, PopoverContent, PopoverTrigger } from './overlay';

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'tw:inline-flex tw:h-5 tw:w-9 tw:shrink-0 tw:cursor-pointer tw:items-center tw:rounded-full tw:p-0.5 tw:transition-colors tw:outline-none tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40 tw:disabled:cursor-not-allowed tw:disabled:opacity-50 tw:data-[state=checked]:bg-primary tw:data-[state=unchecked]:bg-input',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="tw:block tw:size-4 tw:rounded-full tw:bg-white tw:shadow-sm tw:transition-transform tw:data-[state=checked]:translate-x-4 tw:rtl:data-[state=checked]:-translate-x-4"
      />
    </SwitchPrimitive.Root>
  );
}

export function Checkbox({ className, ...props }: ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        'tw:inline-flex tw:size-4 tw:shrink-0 tw:cursor-pointer tw:items-center tw:justify-center tw:rounded-[4px] tw:border tw:border-input tw:outline-none tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/40 tw:disabled:opacity-50 tw:data-[state=checked]:border-primary tw:data-[state=checked]:bg-primary tw:data-[state=checked]:text-primary-foreground tw:data-[state=indeterminate]:border-primary tw:data-[state=indeterminate]:bg-primary tw:data-[state=indeterminate]:text-primary-foreground',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="tw:flex tw:items-center tw:justify-center"
      >
        {props.checked === 'indeterminate' ? (
          <Minus aria-hidden className="tw:size-3" />
        ) : (
          <Check aria-hidden className="tw:size-3" strokeWidth={3} />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

const TRIGGER =
  'tw:inline-flex tw:cursor-pointer tw:items-center tw:justify-between tw:gap-2 tw:rounded-md tw:border tw:border-input tw:bg-card tw:px-3 tw:text-sm tw:text-foreground tw:outline-none tw:focus-visible:border-ring tw:focus-visible:ring-[3px] tw:focus-visible:ring-ring/30 tw:disabled:opacity-50';

export interface SelectOption<T extends string> {
  value: T;
  label: ReactNode;
}

/** A single-choice select. `value` empty shows the placeholder. */
export function Select<T extends string>({
  id,
  value,
  options,
  onValueChange,
  placeholder,
  size = 'default',
  className,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: T;
  options: readonly SelectOption<T>[];
  onValueChange: (value: T) => void;
  placeholder?: string;
  size?: 'default' | 'sm';
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={(v) => onValueChange(v as T)}>
      <SelectPrimitive.Trigger
        id={id}
        data-slot="select-trigger"
        aria-label={ariaLabel}
        className={cn(TRIGGER, size === 'sm' ? 'tw:h-7 tw:px-2 tw:text-xs' : 'tw:h-9', className)}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <ChevronDown aria-hidden className="tw:size-3.5 tw:opacity-60" />
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          data-slot="select-content"
          position="popper"
          sideOffset={4}
          className="tw:z-[1200] tw:max-h-(--radix-select-content-available-height) tw:min-w-(--radix-select-trigger-width) tw:animate-pop tw:overflow-hidden tw:rounded-md tw:border tw:bg-popover tw:text-popover-foreground tw:shadow-md"
        >
          <SelectPrimitive.ScrollUpButton className="tw:flex tw:justify-center tw:py-1">
            <ChevronUp aria-hidden className="tw:size-4" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="tw:max-h-72 tw:p-1">
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                data-slot="select-item"
                className="tw:relative tw:flex tw:cursor-pointer tw:items-center tw:rounded-sm tw:py-1.5 tw:ps-2 tw:pe-8 tw:text-sm tw:outline-none tw:select-none tw:data-[highlighted]:bg-accent tw:data-[highlighted]:text-accent-foreground"
              >
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="tw:absolute tw:end-2">
                  <Check aria-hidden className="tw:size-4" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="tw:flex tw:justify-center tw:py-1">
            <ChevronDown aria-hidden className="tw:size-4" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/** Several choices from a searchable list of checkboxes. */
export function MultiSelect<T extends string | number>({
  id,
  value,
  options,
  onValueChange,
  placeholder,
  searchLabel,
}: {
  id?: string;
  value: readonly T[];
  options: readonly { value: T; label: string }[];
  onValueChange: (value: T[]) => void;
  placeholder: string;
  searchLabel: string;
}) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle ? options.filter((o) => o.label.toLowerCase().includes(needle)) : options;
  const labels = value.map((v) => options.find((o) => o.value === v)?.label ?? String(v));

  const toggle = (v: T, on: boolean) =>
    onValueChange(on ? [...value, v] : value.filter((x) => x !== v));

  return (
    <Popover onOpenChange={(open) => !open && setQuery('')}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          data-slot="multi-select"
          className={cn(TRIGGER, 'tw:h-9 tw:w-full')}
        >
          <span
            data-slot="multi-select-value"
            className={cn('tw:truncate', labels.length === 0 && 'tw:text-muted-foreground')}
          >
            {labels.length > 0 ? labels.join(', ') : placeholder}
          </span>
          <ChevronDown aria-hidden className="tw:size-3.5 tw:opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="tw:w-(--radix-popover-trigger-width) tw:min-w-56 tw:p-1"
      >
        {options.length > 8 && (
          <input
            data-slot="multi-select-search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="tw:mb-1 tw:h-8 tw:w-full tw:border-b tw:border-border tw:px-2 tw:text-sm tw:outline-none"
          />
        )}
        <div data-slot="multi-select-list" className="tw:max-h-60 tw:overflow-y-auto">
          {shown.length === 0 && (
            <div
              data-slot="multi-select-empty"
              className="tw:p-3 tw:text-center tw:text-muted-foreground"
            >
              —
            </div>
          )}
          {shown.map((o) => (
            <label
              key={o.value}
              data-slot="multi-select-item"
              className="tw:flex tw:cursor-pointer tw:items-center tw:gap-2 tw:rounded-sm tw:px-2 tw:py-1.5 tw:text-sm tw:hover:bg-accent"
            >
              <Checkbox
                checked={value.includes(o.value)}
                onCheckedChange={(on) => toggle(o.value, on === true)}
              />
              <bdi className="tw:truncate">{o.label}</bdi>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A row of mutually exclusive choices; one is always selected. */
export function Segmented<T extends string>({
  value,
  options,
  onValueChange,
  className,
  'aria-label': ariaLabel,
}: {
  value: T;
  options: readonly SelectOption<T>[];
  onValueChange: (value: T) => void;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      data-slot="segmented"
      aria-label={ariaLabel}
      // Radix reports '' when the active item is pressed again; keep the choice.
      value={value || '__all__'}
      onValueChange={(v) => v && onValueChange((v === '__all__' ? '' : v) as T)}
      className={cn(
        'tw:inline-flex tw:max-w-full tw:flex-wrap tw:items-center tw:gap-0.5 tw:rounded-md tw:bg-muted tw:p-0.5',
        className,
      )}
    >
      {options.map((o) => (
        <ToggleGroupPrimitive.Item
          key={o.value}
          value={o.value || '__all__'}
          data-slot="segmented-item"
          className="tw:h-7 tw:cursor-pointer tw:rounded-sm tw:px-2.5 tw:text-[13px] tw:font-medium tw:text-muted-foreground tw:transition-colors tw:outline-none tw:hover:text-foreground tw:focus-visible:ring-2 tw:focus-visible:ring-ring tw:data-[state=on]:bg-card tw:data-[state=on]:text-foreground tw:data-[state=on]:shadow-xs"
        >
          {o.label}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
}

export function Progress({
  value,
  color,
  className,
  ...props
}: ComponentProps<typeof ProgressPrimitive.Root> & { value: number; color?: string }) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      className={cn('tw:h-2 tw:w-full tw:overflow-hidden tw:rounded-full tw:bg-muted', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="tw:h-full tw:rounded-full tw:bg-primary tw:transition-[width]"
        style={{ width: `${value}%`, background: color }}
      />
    </ProgressPrimitive.Root>
  );
}
