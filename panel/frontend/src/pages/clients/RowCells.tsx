import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, Pencil, QrCode, RotateCcw, Trash2 } from 'lucide-react';

import { Badge } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { Popover, PopoverContent, PopoverTrigger, Tooltip } from '@/components/shadcn/overlay';
import { formatInboundLabel } from '@/lib/inbounds/label';
import type { InboundOption } from '@/hooks/useClients';

interface ClientRowActionsProps {
  email: string;
  onShowQr: (email: string) => void;
  onShowInfo: (email: string) => void;
  onResetTraffic: (email: string) => void;
  onEdit: (email: string) => void;
  onDelete: (email: string) => void;
}

// Five Tooltip-wrapped buttons per row, none of which depend on traffic, so the
// memo keeps a traffic push from re-rendering them for every visible row.
// Keyed on the email rather than the row object, because a push replaces the row
// object of every client whose counters moved; the page resolves the live row.
export const ClientRowActions = memo(function ClientRowActions({
  email,
  onShowQr,
  onShowInfo,
  onResetTraffic,
  onEdit,
  onDelete,
}: ClientRowActionsProps) {
  const { t } = useTranslation();
  const actions = [
    { label: t('pages.clients.qrCode'), icon: QrCode, run: onShowQr },
    { label: t('pages.clients.clientInfo'), icon: Info, run: onShowInfo },
    { label: t('pages.inbounds.resetTraffic'), icon: RotateCcw, run: onResetTraffic },
    { label: t('edit'), icon: Pencil, run: onEdit },
    { label: t('delete'), icon: Trash2, run: onDelete, destructive: true },
  ];
  return (
    <div data-slot="row-actions" className="tw:flex tw:items-center">
      {actions.map(({ label, icon: Icon, run, destructive }) => (
        <Tooltip key={label} content={label}>
          <Button
            variant={destructive ? 'ghost-destructive' : 'ghost'}
            size="icon-sm"
            aria-label={label}
            onClick={() => run(email)}
          >
            <Icon aria-hidden />
          </Button>
        </Tooltip>
      ))}
    </div>
  );
});

interface ClientInboundChipsProps {
  ids: number[];
  inboundsById: Record<number, InboundOption>;
  /** CSS colour of the dot that marks each protocol. */
  protocolColors: Record<string, string>;
  chipLimit: number;
}

// Attachments never change on a traffic push either, so the same memoisation
// applies: one Tooltip per visible chip plus a Popover for the overflow.
export const ClientInboundChips = memo(function ClientInboundChips({
  ids,
  inboundsById,
  protocolColors,
  chipLimit,
}: ClientInboundChipsProps) {
  if (ids.length === 0) return <span className="cell-empty">—</span>;

  const chip = (id: number) => {
    const inbound = inboundsById[id];
    const label = formatInboundLabel(inbound?.tag, inbound?.remark);
    const color = protocolColors[(inbound?.protocol || '').toLowerCase()];
    return (
      <Tooltip key={id} content={label}>
        <Badge variant="outline" className="tw:max-w-44">
          <span
            data-slot="protocol-dot"
            className="tw:size-1.5 tw:shrink-0 tw:rounded-full tw:bg-muted-foreground"
            style={color ? { background: color } : undefined}
          />
          <bdi className="tw:truncate">{label}</bdi>
        </Badge>
      </Tooltip>
    );
  };

  const overflow = ids.slice(chipLimit);
  return (
    <>
      {ids.slice(0, chipLimit).map(chip)}
      {overflow.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-slot="chip-overflow"
              className="tw:cursor-pointer tw:rounded-sm tw:border tw:border-border tw:bg-secondary tw:px-2 tw:py-0.5 tw:text-xs tw:font-medium"
            >
              +{overflow.length}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="tw:flex tw:max-h-72 tw:max-w-72 tw:flex-col tw:items-start tw:gap-1 tw:overflow-y-auto"
          >
            {overflow.map(chip)}
          </PopoverContent>
        </Popover>
      )}
    </>
  );
});
