import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ConfigProvider, Layout, Spin, message } from 'antd';
import { RefreshCw, Save } from 'lucide-react';

import { Alert } from '@/components/shadcn/alert';
import { Badge } from '@/components/shadcn/badge';
import type { BadgeVariant } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { Card, CardContent, CardHeader } from '@/components/shadcn/card';
import { HttpUtil } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { useTheme } from '@/hooks/useTheme';
import { useAllSettings } from '@/api/queries/useAllSettings';
import { keys } from '@/api/queryKeys';
import { AllSettingSchema } from '@/schemas/setting';
import AppSidebar from '@/layouts/AppSidebar';
import OpenVPNTab from '@/pages/settings/OpenVPNTab';
import L2TPTab from '@/pages/l2tp/L2TPTab';
import TunnelUsers from '@/pages/openvpn/TunnelUsers';
import { parseEmails, type TunnelKind } from '@/pages/openvpn/tunnel';
import '@/pages/settings/SettingsPage.css';

interface TunnelStatus {
  supported: boolean;
  installed: boolean;
  running: boolean;
  error: string;
  log: string[] | null;
}

const TEXT = {
  openvpn: { notInstalled: 'pages.openvpn.notInstalled', log: 'pages.openvpn.log' },
  l2tp: { notInstalled: 'pages.l2tp.notInstalled', log: 'pages.l2tp.log' },
} as const;
const TITLE = { openvpn: 'OpenVPN', l2tp: 'L2TP' } as const;

/** The OpenVPN or L2TP server page: settings, users, status and log. */
export default function TunnelPage({ kind }: { kind: TunnelKind }) {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);

  const { allSetting, updateSetting, fetched, spinning, saveDisabled, saveAll } = useAllSettings();
  const [status, setStatus] = useState<TunnelStatus | null>(null);
  const queryClient = useQueryClient();
  // The bots add tunnel users behind this page's back, and the settings cache never
  // goes stale on its own: re-read the user list on open and every 30 s while nothing is unsaved.
  const idle = useRef(true);
  useEffect(() => {
    idle.current = saveDisabled;
  }, [saveDisabled]);
  useEffect(() => {
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: keys.clients.all() });
      if (idle.current) void queryClient.invalidateQueries({ queryKey: keys.settings.all() });
    };
    refresh();
    const id = window.setInterval(refresh, 30_000);
    return () => window.clearInterval(id);
  }, [queryClient]);

  const loadStatus = useCallback(async () => {
    const msg = (await HttpUtil.post(`/panel/api/setting/${kind}Status`, undefined, {
      silent: true,
    })) as { success?: boolean; obj?: TunnelStatus };
    if (msg?.success && msg.obj) setStatus(msg.obj);
  }, [kind]);

  useEffect(() => {
    const first = window.setTimeout(loadStatus, 0);
    const id = window.setInterval(loadStatus, 10_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [loadStatus]);

  async function onSave() {
    const result = AllSettingSchema.safeParse(allSetting);
    if (!result.success) {
      const issue = result.error.issues[0];
      messageApi.error(`${issue?.path.join('.') ?? 'value'}: ${issue?.message ?? ''}`);
      return;
    }
    await saveAll();
    window.setTimeout(loadStatus, 12_000);
  }

  const enabled = kind === 'l2tp' ? allSetting.l2tpEnable : allSetting.openvpnEnable;
  const otherEmails = parseEmails(
    kind === 'l2tp' ? allSetting.openvpnClients : allSetting.l2tpClients,
  );

  const pageClass = ['settings-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');

  let state: { variant: BadgeVariant; text: string } = {
    variant: 'secondary',
    text: t('pages.openvpn.stopped'),
  };
  if (status && !status.supported)
    state = { variant: 'warning', text: t('pages.openvpn.unsupported') };
  else if (status && !status.installed)
    state = { variant: 'destructive', text: t(TEXT[kind].notInstalled) };
  else if (status?.running) state = { variant: 'success', text: t('pages.openvpn.running') };

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      <Layout className={pageClass}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Spin aria-live="off" spinning={spinning || !fetched} delay={200} size="large">
              {!fetched ? (
                <div className="loading-spacer" />
              ) : (
                <div className="tw:flex tw:flex-col tw:gap-4">
                  <Card>
                    <CardHeader
                      title={
                        <>
                          {TITLE[kind]}
                          <Badge variant={state.variant}>{state.text}</Badge>
                        </>
                      }
                      action={
                        <>
                          <Button variant="outline" onClick={loadStatus}>
                            <RefreshCw aria-hidden />
                            {t('pages.openvpn.refresh')}
                          </Button>
                          <Button disabled={saveDisabled} onClick={onSave}>
                            <Save aria-hidden />
                            {t('pages.settings.save')}
                          </Button>
                        </>
                      }
                    />
                    <CardContent>
                      {kind === 'l2tp' ? (
                        <L2TPTab allSetting={allSetting} updateSetting={updateSetting} />
                      ) : (
                        <OpenVPNTab allSetting={allSetting} updateSetting={updateSetting} />
                      )}
                    </CardContent>
                  </Card>
                  {enabled && <TunnelUsers kind={kind} otherEmails={otherEmails} />}
                  {enabled && status && (
                    <Card>
                      <CardHeader title={t(TEXT[kind].log)} />
                      <CardContent className="tw:flex tw:flex-col tw:gap-3">
                        {status.error && <Alert tone="destructive" title={status.error} />}
                        <pre
                          dir="ltr"
                          className="tw:m-0 tw:max-h-80 tw:overflow-auto tw:rounded-md tw:bg-muted tw:p-3 tw:text-xs tw:whitespace-pre-wrap"
                        >
                          {(status.log ?? []).join('\n') || '—'}
                        </pre>
                      </CardContent>
                    </Card>
                  )}
                </div>
              )}
            </Spin>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
