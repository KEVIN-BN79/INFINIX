import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  Col,
  ConfigProvider,
  Layout,
  Row,
  Space,
  Spin,
  Tag,
  message,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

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
  const emails = parseEmails(kind === 'l2tp' ? allSetting.l2tpClients : allSetting.openvpnClients);
  const otherEmails = parseEmails(
    kind === 'l2tp' ? allSetting.openvpnClients : allSetting.l2tpClients,
  );

  const pageClass = ['settings-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');

  let state: { color: string; text: string } = {
    color: 'default',
    text: t('pages.openvpn.stopped'),
  };
  if (status && !status.supported)
    state = { color: 'warning', text: t('pages.openvpn.unsupported') };
  else if (status && !status.installed)
    state = { color: 'error', text: t(TEXT[kind].notInstalled) };
  else if (status?.running) state = { color: 'success', text: t('pages.openvpn.running') };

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
                <Row gutter={[16, 12]}>
                  <Col span={24}>
                    <Card>
                      <Space wrap>
                        <Button type="primary" disabled={saveDisabled} onClick={onSave}>
                          {t('pages.settings.save')}
                        </Button>
                        <Tag color={state.color}>{state.text}</Tag>
                        <Button icon={<ReloadOutlined aria-hidden />} onClick={loadStatus}>
                          {t('pages.openvpn.refresh')}
                        </Button>
                      </Space>
                    </Card>
                  </Col>
                  <Col span={24}>
                    <Card>
                      {kind === 'l2tp' ? (
                        <L2TPTab allSetting={allSetting} updateSetting={updateSetting} />
                      ) : (
                        <OpenVPNTab allSetting={allSetting} updateSetting={updateSetting} />
                      )}
                    </Card>
                  </Col>
                  {enabled && (
                    <Col span={24}>
                      <TunnelUsers kind={kind} emails={emails} otherEmails={otherEmails} />
                    </Col>
                  )}
                  {enabled && status && (
                    <Col span={24}>
                      <Card title={t(TEXT[kind].log)}>
                        {status.error && (
                          <Alert
                            type="error"
                            showIcon
                            style={{ marginBottom: 12 }}
                            title={status.error}
                          />
                        )}
                        <pre
                          dir="ltr"
                          style={{
                            maxHeight: 320,
                            overflow: 'auto',
                            margin: 0,
                            fontSize: 12,
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {(status.log ?? []).join('\n') || '—'}
                        </pre>
                      </Card>
                    </Col>
                  )}
                </Row>
              )}
            </Spin>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
