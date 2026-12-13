import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';

import { Button } from '@/components/shadcn/button';
import { Checkbox, MultiSelect, Segmented } from '@/components/shadcn/controls';
import { Field, Input } from '@/components/shadcn/input';
import { Sheet } from '@/components/shadcn/overlay';
import type { InboundOption } from '@/hooks/useClients';
import type { NodeRecord } from '@/schemas/node';
import { formatInboundLabel } from '@/lib/inbounds/label';
import { emptyFilters, type ClientFilters } from './filters';

interface FilterDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: ClientFilters;
  onChange: (next: ClientFilters) => void;
  inbounds: InboundOption[];
  protocols: string[];
  groups: string[];
  nodes: NodeRecord[];
}

const BUCKET_KEYS = ['active', 'expiring', 'depleted', 'deactive', 'online'] as const;

export default function FilterDrawer({
  open,
  onOpenChange,
  filters,
  onChange,
  inbounds,
  protocols,
  groups,
  nodes,
}: FilterDrawerProps) {
  const { t } = useTranslation();
  const uid = useId();

  function patch<K extends keyof ClientFilters>(key: K, value: ClientFilters[K]) {
    onChange({ ...filters, [key]: value });
  }

  const inboundOptions = useMemo(
    () =>
      inbounds.map((ib) => ({
        value: ib.id,
        label: formatInboundLabel(ib.tag, ib.remark),
      })),
    [inbounds],
  );

  const protocolOptions = useMemo(
    () => protocols.map((p) => ({ value: p, label: p })),
    [protocols],
  );

  const groupOptions = useMemo(() => groups.map((g) => ({ value: g, label: g })), [groups]);

  // 0 is the "local panel" sentinel (inbounds without a nodeId) — see
  // ClientFilters.nodeIds (#4997).
  const nodeOptions = useMemo(
    () => [
      { value: 0, label: t('pages.clients.filters.localPanel') },
      ...nodes.map((n) => ({ value: n.id, label: n.name || `#${n.id}` })),
    ],
    [nodes, t],
  );

  const day = (ms?: number) => (ms ? dayjs(ms).format('YYYY-MM-DD') : '');
  const gb = (raw: string) => (raw === '' ? undefined : Math.max(0, Number(raw)));
  const presence = [
    { value: '' as const, label: t('all') },
    { value: 'yes' as const, label: t('pages.clients.has') },
    { value: 'no' as const, label: t('pages.clients.hasNot') },
  ];
  const expiry = t('pages.clients.expiryTime');
  const usage = `${t('pages.clients.traffic')} (GB)`;

  return (
    <Sheet
      title={t('pages.clients.filterTitle')}
      open={open}
      onOpenChange={onOpenChange}
      footer={
        <>
          <Button variant="outline-destructive" onClick={() => onChange(emptyFilters())}>
            {t('pages.clients.clearAllFilters')}
          </Button>
          <Button onClick={() => onOpenChange(false)}>{t('done')}</Button>
        </>
      }
    >
      <div className="tw:flex tw:flex-col tw:gap-5">
        <div
          role="group"
          aria-labelledby={`${uid}-status`}
          className="tw:flex tw:flex-col tw:gap-2"
        >
          <span id={`${uid}-status`} className="tw:text-sm tw:font-medium">
            {t('status')}
          </span>
          {BUCKET_KEYS.map((k) => (
            <label
              key={k}
              className="tw:flex tw:cursor-pointer tw:items-center tw:gap-2 tw:text-sm"
            >
              <Checkbox
                checked={filters.buckets.includes(k)}
                onCheckedChange={(on) =>
                  patch(
                    'buckets',
                    on === true ? [...filters.buckets, k] : filters.buckets.filter((b) => b !== k),
                  )
                }
              />
              {bucketLabel(k, t)}
            </label>
          ))}
        </div>

        <Field label={t('pages.inbounds.protocol')} htmlFor={`${uid}-protocols`}>
          <MultiSelect
            id={`${uid}-protocols`}
            value={filters.protocols}
            onValueChange={(v) => patch('protocols', v)}
            options={protocolOptions}
            placeholder={t('all')}
            searchLabel={t('search')}
          />
        </Field>

        <Field label={t('pages.clients.attachedInbounds')} htmlFor={`${uid}-inbounds`}>
          <MultiSelect
            id={`${uid}-inbounds`}
            value={filters.inboundIds}
            onValueChange={(v) => patch('inboundIds', v)}
            options={inboundOptions}
            placeholder={t('all')}
            searchLabel={t('search')}
          />
        </Field>

        {nodes.length > 0 && (
          <Field label={t('pages.clients.filters.nodes')} htmlFor={`${uid}-nodes`}>
            <MultiSelect
              id={`${uid}-nodes`}
              value={filters.nodeIds}
              onValueChange={(v) => patch('nodeIds', v)}
              options={nodeOptions}
              placeholder={t('all')}
              searchLabel={t('search')}
            />
          </Field>
        )}

        <Field label={t('pages.clients.group')} htmlFor={`${uid}-groups`}>
          <MultiSelect
            id={`${uid}-groups`}
            value={filters.groups}
            onValueChange={(v) => patch('groups', v)}
            options={groupOptions}
            placeholder={t('all')}
            searchLabel={t('search')}
          />
        </Field>

        <Field label={expiry} htmlFor={`${uid}-expiry`}>
          <div className="tw:grid tw:grid-cols-2 tw:gap-2">
            <Input
              id={`${uid}-expiry`}
              type="date"
              aria-label={`${expiry} ${t('from')}`}
              max={day(filters.expiryTo) || undefined}
              value={day(filters.expiryFrom)}
              onChange={(e) =>
                patch(
                  'expiryFrom',
                  e.target.value ? dayjs(e.target.value).startOf('day').valueOf() : undefined,
                )
              }
            />
            <Input
              type="date"
              aria-label={`${expiry} ${t('to')}`}
              min={day(filters.expiryFrom) || undefined}
              value={day(filters.expiryTo)}
              onChange={(e) =>
                patch(
                  'expiryTo',
                  e.target.value ? dayjs(e.target.value).endOf('day').valueOf() : undefined,
                )
              }
            />
          </div>
        </Field>

        <Field label={usage} htmlFor={`${uid}-usage-from`}>
          <div className="tw:grid tw:grid-cols-2 tw:gap-2">
            <Input
              id={`${uid}-usage-from`}
              type="number"
              min={0}
              aria-label={`${usage} ${t('from')}`}
              placeholder={t('from')}
              value={filters.usageFromGB ?? ''}
              onChange={(e) => patch('usageFromGB', gb(e.target.value))}
            />
            <Input
              type="number"
              min={0}
              aria-label={`${usage} ${t('to')}`}
              placeholder={t('to')}
              value={filters.usageToGB ?? ''}
              onChange={(e) => patch('usageToGB', gb(e.target.value))}
            />
          </div>
        </Field>

        <Field label={t('pages.clients.renew')}>
          <Segmented
            aria-label={t('pages.clients.renew')}
            className="tw:self-start"
            value={filters.autoRenew}
            onValueChange={(v) => patch('autoRenew', v)}
            options={[
              { value: '', label: t('all') },
              { value: 'on', label: t('enabled') },
              { value: 'off', label: t('disabled') },
            ]}
          />
        </Field>

        <Field label={t('pages.clients.telegramId')}>
          <Segmented
            aria-label={t('pages.clients.telegramId')}
            className="tw:self-start"
            value={filters.hasTgId}
            onValueChange={(v) => patch('hasTgId', v)}
            options={presence}
          />
        </Field>

        <Field label={t('pages.clients.comment')}>
          <Segmented
            aria-label={t('pages.clients.comment')}
            className="tw:self-start"
            value={filters.hasComment}
            onValueChange={(v) => patch('hasComment', v)}
            options={presence}
          />
        </Field>
      </div>
    </Sheet>
  );
}

function bucketLabel(key: string, t: (k: string) => string): string {
  switch (key) {
    case 'active':
      return t('subscription.active');
    case 'expiring':
      return t('depletingSoon');
    case 'depleted':
      return t('depleted');
    case 'deactive':
      return t('disabled');
    case 'online':
      return t('online');
    default:
      return key;
  }
}
