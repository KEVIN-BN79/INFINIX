import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Progress } from '@/components/shadcn/controls';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/shadcn/overlay';
import InfinityIcon from '@/components/ui/InfinityIcon';
import { useTheme } from '@/hooks/useTheme';
import { computeTrafficDisplay } from '@/lib/clients/traffic-display';
import { SizeFormatter } from '@/utils';
import './ClientTrafficCell.css';

export interface ClientTrafficCellProps {
  up?: number;
  down?: number;
  total?: number;
  enabled?: boolean;
  trafficDiff?: number;
  compact?: boolean;
}

// Every prop is a primitive and the component is pure, so the memo bails out
// whenever a client's counters did not move — which is most of them on most
// pushes. Each skipped instance is one Popover, one Progress,
// a useTranslation subscription and a theme context read, times up to 200 rows.
const ClientTrafficCell = memo(function ClientTrafficCell({
  up = 0,
  down = 0,
  total = 0,
  enabled = true,
  trafficDiff = 0,
  compact = false,
}: ClientTrafficCellProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);

  const display = useMemo(
    () => computeTrafficDisplay({ up, down, total, enabled, trafficDiff }, isDark),
    [up, down, total, enabled, trafficDiff, isDark],
  );

  const popover = (
    <table className="client-traffic-popover">
      <tbody>
        <tr>
          <td>↑</td>
          <td>{SizeFormatter.sizeFormat(up)}</td>
          <td>↓</td>
          <td>{SizeFormatter.sizeFormat(down)}</td>
        </tr>
        {!display.isUnlimited && (
          <tr>
            <td colSpan={2}>{t('remained')}</td>
            <td colSpan={2}>{SizeFormatter.sizeFormat(display.remaining)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );

  const rootClass = [
    'client-traffic-cell',
    compact ? 'is-compact' : '',
    display.isUnlimited ? 'is-unlimited' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          data-slot="traffic-cell"
          type="button"
          className={rootClass}
          onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(false)}
        >
          <span className="client-traffic-cell-used">{SizeFormatter.sizeFormat(display.used)}</span>
          <Progress
            className="client-traffic-cell-bar"
            aria-label={`${SizeFormatter.sizeFormat(display.used)} / ${display.isUnlimited ? t('subscription.unlimited') : SizeFormatter.sizeFormat(total)}`}
            value={display.percent}
            color={display.strokeColor}
          />
          <span className="client-traffic-cell-limit">
            {display.isUnlimited ? (
              <span
                className="client-traffic-cell-infinity"
                role="img"
                aria-label={t('subscription.unlimited')}
              >
                <InfinityIcon />
              </span>
            ) : (
              SizeFormatter.sizeFormat(total)
            )}
          </span>
        </button>
      </PopoverTrigger>
      {/* Hover opens it, so focus must stay where it is. */}
      <PopoverContent
        side="top"
        className="tw:pointer-events-none"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {popover}
      </PopoverContent>
    </Popover>
  );
});

export default ClientTrafficCell;
