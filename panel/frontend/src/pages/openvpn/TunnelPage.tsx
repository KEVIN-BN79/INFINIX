import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Col, ConfigProvider, Layout, Row, Space, Spin, Tag, message } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { HttpUtil } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { useTheme } from '@/hooks/useTheme';
import { useAllSettings } from '@/api/queries/useAllSettings';
import { AllSettingSchema } from '@/schemas/setting';
import AppSidebar from '@/layouts/AppSidebar';
import OpenVPNTab from '@/pages/settings/OpenVPNTab';
import '@/pages/settings/SettingsPage.css';

interface OpenVPNStatus {
  supported: boolean;
  installed: boolean;
  running: boolean;
  error: string;
  log: string[] | null;
}

export default function OpenVPNPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);

  const { allSetting, updateSetting, fetched, spinning, saveDisabled, saveAll } = useAllSettings();
  const [status, setStatus] = useState<OpenVPNStatus | null>(null);

  const loadStatus = useCallback(async () => {
    const msg = (await HttpUtil.post('/panel/api/setting/openvpnStatus', undefined, {
      silent: true,
    })) as { success?: boolean; obj?: OpenVPNStatus };
    if (msg?.success && msg.obj) setStatus(msg.obj);
  }, []);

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

  const pageClass = ['settings-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');

  let state: { color: string; text: string } = { color: 'default', text: t('pages.openvpn.stopped') };
  if (status && !status.supported) state = { color: 'warning', text: t('pages.openvpn.unsupported') };
  else if (status && !status.installed)
    state = { color: 'error', text: t('pages.openvpn.notInstalled') };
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
                      <OpenVPNTab allSetting={allSetting} updateSetting={updateSetting} />
                    </Card>
                  </Col>
                  {allSetting.openvpnEnable && status && (
                    <Col span={24}>
                      <Card title={t('pages.openvpn.log')}>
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
