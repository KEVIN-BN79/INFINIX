import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  Cable,
  ChartArea,
  DatabaseBackup,
  Download,
  FileCode,
  FileText,
  Play,
  Power,
  RotateCw,
  ScrollText,
} from 'lucide-react';

import { formatPanelVersion } from '@/lib/panel-version';
import { Badge } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { ConfirmDialog, Tooltip } from '@/components/shadcn/overlay';
import { activateOnKey } from '@/utils/a11y';
import type { Status } from '@/models/status';

interface OverviewActionBarProps {
  status: Status;
  isMobile: boolean;
  accessLogEnable: boolean;
  panelVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  onStopXray: () => void | Promise<void>;
  onRestartXray: () => void;
  onOpenLogs: () => void;
  onOpenXrayLogs: () => void;
  onOpenAmneziaWGLogs: () => void;
  onOpenConfig: () => void;
  onOpenBackup: () => void;
  onOpenSystemHistory: () => void;
  onOpenXrayMetrics: () => void;
  onOpenPanelUpdate: () => void;
  onOpenVersionSwitch: () => void;
}

interface BarAction {
  key: string;
  icon: ReactNode;
  text: string;
  onClick: () => void;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}

const XRAY_STATE_KEYS: Record<string, string> = {
  running: 'pages.index.xrayStatusRunning',
  stop: 'pages.index.xrayStatusStop',
  error: 'pages.index.xrayStatusError',
};

export default function OverviewActionBar({
  status,
  isMobile,
  accessLogEnable,
  panelVersion,
  latestVersion,
  updateAvailable,
  onStopXray,
  onRestartXray,
  onOpenLogs,
  onOpenXrayLogs,
  onOpenAmneziaWGLogs,
  onOpenConfig,
  onOpenBackup,
  onOpenSystemHistory,
  onOpenXrayMetrics,
  onOpenPanelUpdate,
  onOpenVersionSwitch,
}: OverviewActionBarProps) {
  const { t } = useTranslation();
  const [confirmStop, setConfirmStop] = useState(false);
  const stateText = t(XRAY_STATE_KEYS[status.xray.state] ?? 'pages.index.xrayStatusUnknown');
  const hasVersion = !!status.xray.version && status.xray.version !== 'Unknown';
  const isStopped = status.xray.state === 'stop';

  const actionGroups: BarAction[][] = [
    [
      {
        key: 'restart',
        icon: isStopped ? <Play aria-hidden /> : <RotateCw aria-hidden />,
        text: t(isStopped ? 'pages.index.startXray' : 'pages.index.restartXray'),
        onClick: onRestartXray,
        primary: true,
      },
      {
        key: 'stop',
        icon: <Power aria-hidden />,
        text: t('pages.index.stopXray'),
        danger: true,
        disabled: isStopped,
        hint: isStopped ? t('pages.index.stopXrayDisabledHint') : undefined,
        onClick: () => setConfirmStop(true),
      },
    ],
    [
      {
        key: 'logs',
        icon: <ScrollText aria-hidden />,
        text: t('pages.index.logs'),
        onClick: onOpenLogs,
      },
      ...(accessLogEnable
        ? [
            {
              key: 'accessLogs',
              icon: <FileText aria-hidden />,
              text: t('pages.index.accessLogs'),
              onClick: onOpenXrayLogs,
            },
          ]
        : []),
      ...(status.amneziawg.configured
        ? [
            {
              key: 'amneziawgLogs',
              icon: <Cable aria-hidden />,
              text: t('pages.index.amneziawgLogs'),
              onClick: onOpenAmneziaWGLogs,
            },
          ]
        : []),
      {
        key: 'config',
        icon: <FileCode aria-hidden />,
        text: t('pages.index.config'),
        onClick: onOpenConfig,
      },
      {
        key: 'backup',
        icon: <DatabaseBackup aria-hidden />,
        text: t('pages.index.backupTitle'),
        onClick: onOpenBackup,
      },
    ],
    [
      {
        key: 'history',
        icon: <ChartArea aria-hidden />,
        text: t('pages.index.systemHistoryTitle'),
        onClick: onOpenSystemHistory,
      },
      {
        key: 'metrics',
        icon: <Activity aria-hidden />,
        text: t('pages.index.xrayMetricsTitle'),
        onClick: onOpenXrayMetrics,
      },
    ],
  ];

  const statePill = (
    <span className="ov-state" data-state={status.xray.state}>
      <span className="ov-state-dot" style={{ color: status.xray.color }} />
      <span>{`${t('pages.index.xrayStatus')} · ${stateText}`}</span>
      {hasVersion && (
        <Tooltip content={t('pages.index.xraySwitch')}>
          <button type="button" className="ov-state-version" onClick={onOpenVersionSwitch}>
            {`v${status.xray.version}`}
          </button>
        </Tooltip>
      )}
    </span>
  );

  return (
    <div className="ov-bar">
      <Tooltip content={status.xray.errorMsg} className="tw:whitespace-pre-wrap">
        {statePill}
      </Tooltip>

      {status.xray.state === 'running' && status.xray.errorMsg ? (
        <Tooltip content={status.xray.errorMsg} className="tw:whitespace-pre-wrap">
          <Badge variant="destructive">{t('pages.index.xrayStatusError')}</Badge>
        </Tooltip>
      ) : null}

      {updateAvailable ? (
        <Badge
          variant="warning"
          className="tw:cursor-pointer tw:py-1"
          role="button"
          tabIndex={0}
          onClick={onOpenPanelUpdate}
          onKeyDown={activateOnKey(onOpenPanelUpdate)}
        >
          <Download aria-hidden />
          {`${t('update')} ${formatPanelVersion(latestVersion)}`}
        </Badge>
      ) : (
        <Tooltip content={t('pages.index.updatePanel')}>
          <button type="button" className="ov-panel-version ov-mono" onClick={onOpenPanelUpdate}>
            {formatPanelVersion(panelVersion)}
          </button>
        </Tooltip>
      )}

      <div className="ov-bar-actions">
        {actionGroups.map((group, groupIndex) => (
          <Fragment key={group[0].key}>
            {groupIndex > 0 && <span className="ov-bar-sep" />}
            {group.map((action) => {
              const button = (
                <Button
                  variant={
                    action.primary ? 'outline' : action.danger ? 'ghost-destructive' : 'ghost'
                  }
                  size={isMobile ? 'icon-sm' : 'sm'}
                  disabled={action.disabled}
                  aria-label={action.text}
                  onClick={action.onClick}
                >
                  {action.icon}
                  {isMobile ? undefined : action.text}
                </Button>
              );
              // A disabled button gets no pointer events, so the hint sits on a wrapper.
              return (
                <Tooltip key={action.key} content={action.hint}>
                  {action.hint ? <span className="tw:inline-flex">{button}</span> : button}
                </Tooltip>
              );
            })}
          </Fragment>
        ))}
      </div>
      <ConfirmDialog
        open={confirmStop}
        onOpenChange={setConfirmStop}
        title={t('pages.index.stopXrayConfirmTitle')}
        description={t('pages.index.stopXrayConfirmContent')}
        confirmText={t('pages.index.stopXrayConfirmOk')}
        onConfirm={onStopXray}
      />
    </div>
  );
}
