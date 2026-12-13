import type { CSSProperties, ReactNode } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from './button';
import { cn } from './cn';
import { Checkbox, Select } from './controls';

export interface Column<T> {
  key: string;
  title: ReactNode;
  width?: number;
  align?: 'start' | 'center' | 'end';
  hidden?: boolean;
  render: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string | number;
  loading?: boolean;
  empty?: ReactNode;
  rowClassName?: (row: T) => string | undefined;
  /** Selected keys; leave out for a table without checkboxes. */
  selected?: readonly string[];
  onSelectedChange?: (keys: string[]) => void;
  maxHeight?: number;
  minWidth?: number;
  className?: string;
}

const ALIGN = { start: 'tw:text-start', center: 'tw:text-center', end: 'tw:text-end' } as const;
const HEAD =
  'tw:h-10 tw:border-b tw:border-border tw:bg-muted tw:px-3 tw:text-xs tw:font-medium tw:whitespace-nowrap tw:text-muted-foreground';

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  empty,
  rowClassName,
  selected,
  onSelectedChange,
  maxHeight,
  minWidth,
  className,
}: DataTableProps<T>) {
  const { t } = useTranslation();
  const visible = columns.filter((c) => !c.hidden);
  const keys = rows.map((row) => String(rowKey(row)));
  const chosen = new Set(selected);
  const onPage = keys.filter((k) => chosen.has(k)).length;

  // Rows on other pages stay selected, so only this page's keys are added or dropped.
  function toggle(changed: readonly string[], on: boolean) {
    const next = new Set(chosen);
    for (const key of changed) {
      if (on) next.add(key);
      else next.delete(key);
    }
    onSelectedChange?.([...next]);
  }

  return (
    <div data-slot="table-frame" className={cn('tw:relative', className)} aria-busy={loading}>
      <div
        data-slot="table-scroll"
        className="tw:overflow-auto tw:rounded-b-xl"
        style={{ maxHeight }}
      >
        <table
          data-slot="table"
          className="tw:w-full tw:border-separate tw:border-spacing-0 tw:text-sm"
          style={{ minWidth }}
        >
          <thead data-slot="table-head" className="tw:sticky tw:top-0 tw:z-[1]">
            <tr>
              {selected && (
                <th data-slot="table-th" className={cn(HEAD, 'tw:w-10')}>
                  <Checkbox
                    aria-label={t('pages.clients.selectAll')}
                    checked={
                      onPage > 0 && onPage === keys.length ? true : onPage > 0 && 'indeterminate'
                    }
                    onCheckedChange={(on) => toggle(keys, on === true)}
                  />
                </th>
              )}
              {visible.map((c) => (
                <th
                  key={c.key}
                  data-slot="table-th"
                  scope="col"
                  className={cn(HEAD, ALIGN[c.align ?? 'start'])}
                  style={{ width: c.width, minWidth: c.width } as CSSProperties}
                >
                  {c.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody data-slot="table-body">
            {rows.length === 0 && (
              <tr>
                <td
                  data-slot="table-empty"
                  colSpan={visible.length + (selected ? 1 : 0)}
                  className="tw:px-3 tw:py-12 tw:text-center tw:text-muted-foreground"
                >
                  {empty ?? t('noData')}
                </td>
              </tr>
            )}
            {rows.map((row, i) => (
              <tr
                key={keys[i]}
                data-slot="table-row"
                data-state={chosen.has(keys[i]) ? 'selected' : undefined}
                className={cn(
                  'tw:transition-colors tw:hover:bg-muted/60 tw:data-[state=selected]:bg-primary/10',
                  rowClassName?.(row),
                )}
              >
                {selected && (
                  <td data-slot="table-td" className="tw:border-b tw:border-border tw:px-3">
                    <Checkbox
                      aria-label={keys[i]}
                      checked={chosen.has(keys[i])}
                      onCheckedChange={(on) => toggle([keys[i]], on === true)}
                    />
                  </td>
                )}
                {visible.map((c) => (
                  <td
                    key={c.key}
                    data-slot="table-td"
                    className={cn(
                      'tw:border-b tw:border-border tw:px-3 tw:py-2.5 tw:align-middle tw:whitespace-nowrap',
                      ALIGN[c.align ?? 'start'],
                    )}
                  >
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {loading && (
        <div
          data-slot="table-loading"
          className="tw:absolute tw:inset-0 tw:z-[2] tw:flex tw:items-center tw:justify-center tw:bg-card/60"
        >
          <LoaderCircle aria-hidden className="tw:size-6 tw:animate-spin tw:text-primary-text" />
        </div>
      )}
    </div>
  );
}

/** Page buttons and a page-size select. Renders nothing while everything fits the smallest page. */
export function Pager({
  page,
  pageSize,
  total,
  sizes,
  onChange,
  className,
}: {
  page: number;
  pageSize: number;
  total: number;
  sizes: readonly number[];
  onChange: (page: number, pageSize: number) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (total <= Math.min(pageSize, ...sizes)) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const options = [...new Set([...sizes, pageSize])].sort((a, b) => a - b);
  return (
    <nav
      data-slot="pager"
      aria-label={t('pager.label')}
      className={cn(
        'tw:flex tw:flex-wrap tw:items-center tw:justify-end tw:gap-2 tw:text-sm tw:text-muted-foreground',
        className,
      )}
    >
      <span data-slot="pager-total" className="tw:me-auto tw:tabular-nums">
        {total}
      </span>
      {options.length > 1 && (
        <Select
          size="sm"
          className="tw:h-8 tw:w-20"
          aria-label={t('pager.size')}
          value={String(pageSize)}
          options={options.map((n) => ({ value: String(n), label: String(n) }))}
          onValueChange={(v) => onChange(1, Number(v))}
        />
      )}
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('pager.previous')}
        disabled={page <= 1}
        onClick={() => onChange(page - 1, pageSize)}
      >
        <ChevronLeft aria-hidden className="tw:rtl:rotate-180" />
      </Button>
      <bdi
        dir="ltr"
        className="tw:min-w-14 tw:text-center tw:tabular-nums"
      >{`${page} / ${pages}`}</bdi>
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('pager.next')}
        disabled={page >= pages}
        onClick={() => onChange(page + 1, pageSize)}
      >
        <ChevronRight aria-hidden className="tw:rtl:rotate-180" />
      </Button>
    </nav>
  );
}
