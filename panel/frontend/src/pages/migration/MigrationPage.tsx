import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Col, ConfigProvider, Input, Layout, Progress, Row, Select, Space, Switch, Tag, message } from 'antd';

import { HttpUtil, PromiseUtil } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { useTheme } from '@/hooks/useTheme';
import AppSidebar from '@/layouts/AppSidebar';
import '@/pages/settings/SettingsPage.css';

const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } };

interface Status {
  running: boolean;
  kind: string;
  total: number;
  sent: number;
}
interface FilterResult {
  country: string;
  ip: string;
  checkedAt: number;
  blocked: boolean;
  targets: { port: number; up: number; total: number }[] | null;
}

/** Move the whole panel to a new server, and watch whether this server is filtered somewhere. */
export default function MigrationPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);

  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [countries, setCountries] = useState<string[]>([]);
  const [country, setCountry] = useState('');
  const [auto, setAuto] = useState(false);
  const [result, setResult] = useState<FilterResult | null>(null);
  const [checking, setChecking] = useState(false);

  const loadStatus = useCallback(async () => {
    const msg = await HttpUtil.get<Status>('/panel/api/migration/status', undefined, { silent: true });
    if (msg?.success && msg.obj) setStatus(msg.obj);
  }, []);

  useEffect(() => {
    const load = async () => {
      const info = await HttpUtil.get<{ config: { country: string; auto: boolean }; state: FilterResult }>(
        '/panel/api/migration/filter',
        undefined,
        { silent: true },
      );
      if (info?.success && info.obj) {
        setCountry(info.obj.config.country);
        setAuto(info.obj.config.auto);
        if (info.obj.state.checkedAt) setResult(info.obj.state);
      }
      const list = await HttpUtil.get<string[]>('/panel/api/migration/filter/countries', undefined, { silent: true });
      if (list?.success) setCountries(list.obj ?? []);
      void loadStatus();
    };
    const id = window.setTimeout(load, 0);
    return () => window.clearTimeout(id);
  }, [loadStatus]);

  useEffect(() => {
    if (!status?.running) return;
    const id = window.setInterval(loadStatus, 2000);
    return () => window.clearInterval(id);
  }, [status?.running, loadStatus]);

  async function broadcast(path: 'announce' | 'restore') {
    setBusy(true);
    const msg = await HttpUtil.post(`/panel/api/migration/${path}`, { note }, JSON_HEADERS);
    setBusy(false);
    if (msg?.success) void loadStatus();
  }

  function exportDb() {
    window.location.href = (window.X_UI_BASE_PATH || '') + 'panel/api/server/getDb';
  }

  function importDb() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.dump,.db';
    input.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const form = new FormData();
      form.append('db', file);
      form.append('keepHostSettings', 'true');
      setBusy(true);
      const up = await HttpUtil.post('/panel/api/server/importDB', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (up?.success) {
        await PromiseUtil.waitForPanel(window.location.href);
        window.location.reload();
        return;
      }
      setBusy(false);
    });
    input.click();
  }

  async function saveFilter(next: { country: string; auto: boolean }) {
    setCountry(next.country);
    setAuto(next.auto);
    await HttpUtil.post('/panel/api/migration/filter/config', next, JSON_HEADERS);
  }

  async function checkNow() {
    if (!country) return;
    setChecking(true);
    const msg = await HttpUtil.post<FilterResult>('/panel/api/migration/filter/check', { country }, JSON_HEADERS);
    setChecking(false);
    if (msg?.success && msg.obj) setResult(msg.obj);
  }

  const pageClass = ['settings-page', isDark && 'is-dark', isUltra && 'is-ultra'].filter(Boolean).join(' ');
  const pct = status && status.total > 0 ? Math.round((status.sent / status.total) * 100) : 0;

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      <Layout className={pageClass}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Row gutter={[16, 12]}>
              <Col span={24}>
                <Card title={t('pages.migration.title')}>
                  <p>{t('pages.migration.intro')}</p>
                  {status && status.total > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <div>{t('pages.migration.progress')}: {status.sent}/{status.total} ({status.kind})</div>
                      <Progress percent={pct} status={status.running ? 'active' : 'success'} />
                    </div>
                  )}
                  <Space direction="vertical" size="large" style={{ width: '100%' }}>
                    <div>
                      <h4>{t('pages.migration.s1')}</h4>
                      <p>{t('pages.migration.announceHint')}</p>
                      <Input.TextArea
                        rows={2}
                        maxLength={500}
                        aria-label={t('pages.migration.note')}
                        value={note}
                        placeholder={t('pages.migration.note')}
                        onChange={(e) => setNote(e.target.value)}
                        style={{ marginBottom: 8 }}
                      />
                      <Button danger loading={busy} disabled={status?.running} onClick={() => broadcast('announce')}>
                        {t('pages.migration.announce')}
                      </Button>
                    </div>
                    <div>
                      <h4>{t('pages.migration.s2')}</h4>
                      <Button onClick={exportDb}>{t('pages.migration.export')}</Button>
                    </div>
                    <div>
                      <h4>{t('pages.migration.s3')}</h4>
                      <p>{t('pages.migration.importHint')}</p>
                      <Button loading={busy} onClick={importDb}>
                        {t('pages.migration.importBtn')}
                      </Button>
                    </div>
                    <div>
                      <h4>{t('pages.migration.s4')}</h4>
                      <p>{t('pages.migration.restoreHint')}</p>
                      <Button type="primary" loading={busy} disabled={status?.running} onClick={() => broadcast('restore')}>
                        {t('pages.migration.restore')}
                      </Button>
                    </div>
                  </Space>
                </Card>
              </Col>
              <Col span={24}>
                <Card title={t('pages.migration.fTitle')}>
                  <p>{t('pages.migration.fHint')}</p>
                  <Space wrap>
                    <Select
                      showSearch
                      aria-label={t('pages.migration.fCountry')}
                      style={{ width: 140 }}
                      placeholder={t('pages.migration.fCountry')}
                      value={country || undefined}
                      options={countries.map((c) => ({ value: c, label: c.toUpperCase() }))}
                      onChange={(c) => saveFilter({ country: c, auto })}
                    />
                    <Switch aria-label={t('pages.migration.fAuto')} checked={auto} disabled={!country} onChange={(a) => saveFilter({ country, auto: a })} />
                    <span>{t('pages.migration.fAuto')}</span>
                    <Button loading={checking} disabled={!country} onClick={checkNow}>
                      {t('pages.migration.fCheck')}
                    </Button>
                  </Space>
                  <div style={{ marginTop: 12 }}>
                    {result ? (
                      <Space wrap>
                        <Tag color={result.blocked ? 'red' : 'green'}>
                          {result.country.toUpperCase()} · {result.blocked ? t('pages.migration.fBlocked') : t('pages.migration.fOk')}
                        </Tag>
                        {(result.targets ?? []).map((tg) => (
                          <Tag key={tg.port}>{tg.port}: {tg.up}/{tg.total}</Tag>
                        ))}
                        <span>{t('pages.migration.fLast')}: {new Date(result.checkedAt).toLocaleString()}</span>
                      </Space>
                    ) : (
                      <span>{t('pages.migration.fNone')}</span>
                    )}
                  </div>
                </Card>
              </Col>
            </Row>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
