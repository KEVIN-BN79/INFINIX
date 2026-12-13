import { useTranslation } from 'react-i18next';
import { Clock, Database, Eye, EyeOff, Globe } from 'lucide-react';

import { SizeFormatter, TimeFormatter } from '@/utils';
import { Button } from '@/components/shadcn/button';
import { Card } from '@/components/shadcn/card';
import { Tooltip } from '@/components/shadcn/overlay';
import type { Status } from '@/models/status';

interface SystemStripProps {
  status: Status;
  showIp: boolean;
  onToggleIp: () => void;
}

export default function SystemStrip({ status, showIp, onToggleIp }: SystemStripProps) {
  const { t } = useTranslation();

  return (
    <Card>
      <div className="ov-strip-grid">
        <div className="ov-strip-cell">
          <div className="ov-kicker ov-kicker-icon">
            <Clock aria-hidden size={14} />
            {t('pages.index.uptime')}
          </div>
          <div className="ov-strip-split">
            <div>
              <div className="ov-strip-sub">Xray</div>
              <div className="ov-strip-value">
                {TimeFormatter.formatSecond(status.appStats.uptime)}
              </div>
            </div>
            <span className="ov-strip-split-sep" />
            <div>
              <div className="ov-strip-sub">
                {status.resourceScope === 'container' ? 'CT' : 'OS'}
              </div>
              <div className="ov-strip-value">
                {status.metricAvailable('uptime') ? TimeFormatter.formatSecond(status.uptime) : '—'}
              </div>
            </div>
          </div>
        </div>

        <div className="ov-strip-cell">
          <div className="ov-kicker ov-kicker-icon">
            <Database aria-hidden size={14} />
            {t('pages.index.panel')}
          </div>
          <div className="ov-strip-split">
            <div>
              <div className="ov-strip-sub">{t('pages.index.memory')}</div>
              <div className="ov-strip-value">{SizeFormatter.sizeFormat(status.appStats.mem)}</div>
            </div>
            <span className="ov-strip-split-sep" />
            <div>
              <div className="ov-strip-sub">{t('pages.index.threads')}</div>
              <div className="ov-strip-value">{status.appStats.threads}</div>
            </div>
          </div>
        </div>

        <div className="ov-strip-cell">
          <div className="ov-kicker ov-kicker-icon">
            <Globe aria-hidden size={14} />
            {t('pages.index.ipAddresses')}
            <Tooltip content={t('pages.index.toggleIpVisibility')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="tw:ms-auto tw:-my-2"
                aria-label={t('pages.index.toggleIpVisibility')}
                aria-pressed={showIp}
                onClick={onToggleIp}
              >
                {showIp ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
              </Button>
            </Tooltip>
          </div>
          <div className={`ov-ip${showIp ? '' : ' ip-hidden'}`}>
            <div className="ov-mono">{status.publicIP.ipv4}</div>
            <div className="ov-mono ov-ip-v6">{status.publicIP.ipv6}</div>
          </div>
        </div>
      </div>
    </Card>
  );
}
