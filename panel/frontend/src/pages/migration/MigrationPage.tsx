import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfigProvider, Layout, message } from 'antd';
import {
  CircleCheck,
  CirclePlay,
  CircleX,
  CloudDownload,
  CloudUpload,
  Megaphone,
  Radar,
} from 'lucide-react';

import { HttpUtil, PromiseUtil } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { useTheme } from '@/hooks/useTheme';
import AppSidebar from '@/layouts/AppSidebar';
import { Badge } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { Card, CardContent, CardHeader } from '@/components/shadcn/card';
import { Progress, Select, Switch } from '@/components/shadcn/controls';
import { Textarea } from '@/components/shadcn/input';
import '@/pages/settings/SettingsPage.css';

const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } };

interface Status {
  running: boolean;
  kind: string;
  total: number;
  sent: number;
  frozen: boolean;
}
interface FilterResult {
  country: string;
  ip: string;
  checkedAt: number;
  blocked: boolean;
  targets: { port: number; up: number; total: number }[] | null;
}

/** One numbered step card: a round number, the title, a hint and the action. */
function Step({
  n,
  title,
  hint,
  children,
}: {
  n: number;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <Card className="tw:flex tw:gap-4 tw:p-5">
      <span
        data-slot="step-number"
        className="tw:flex tw:size-8 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:bg-primary/10 tw:text-sm tw:font-semibold tw:text-primary-text"
      >
        {n}
      </span>
      <div className="tw:flex tw:min-w-0 tw:flex-1 tw:flex-col tw:items-start tw:gap-3">
        <div>
          <h2 data-slot="step-title" className="tw:text-[15px] tw:leading-8 tw:font-semibold">
            {title}
          </h2>
          {hint && (
            <p data-slot="step-hint" className="tw:text-sm tw:text-muted-foreground">
              {hint}
            </p>
          )}
        </div>
        {children}
      </div>
    </Card>
  );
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
    const msg = await HttpUtil.get<Status>('/panel/api/migration/status', undefined, {
      silent: true,
    });
    if (msg?.success && msg.obj) setStatus(msg.obj);
  }, []);

  useEffect(() => {
    const load = async () => {
      const info = await HttpUtil.get<{
        config: { country: string; auto: boolean };
        state: FilterResult;
      }>('/panel/api/migration/filter', undefined, { silent: true });
      if (info?.success && info.obj) {
        setCountry(info.obj.config.country);
        setAuto(info.obj.config.auto);
        if (info.obj.state.checkedAt) setResult(info.obj.state);
      }
      const list = await HttpUtil.get<string[]>(
        '/panel/api/migration/filter/countries',
        undefined,
        { silent: true },
      );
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
    const msg = await HttpUtil.post<FilterResult>(
      '/panel/api/migration/filter/check',
      { country },
      JSON_HEADERS,
    );
    setChecking(false);
    if (msg?.success && msg.obj) setResult(msg.obj);
  }

  const pageClass = ['settings-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');
  const pct = status && status.total > 0 ? Math.round((status.sent / status.total) * 100) : 0;

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      <Layout className={pageClass}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <div className="tw:flex tw:flex-col tw:gap-4">
              <Card>
                <CardHeader
                  className="tw:border-b-0"
                  title={t('pages.migration.title')}
                  description={t('pages.migration.intro')}
                  action={
                    status?.frozen && <Badge variant="info">{t('pages.migration.frozen')}</Badge>
                  }
                />
                {status && status.total > 0 && (
                  <CardContent className="tw:flex tw:flex-col tw:gap-2 tw:pt-0">
                    <div className="tw:flex tw:justify-between tw:text-sm tw:text-muted-foreground">
                      <span>{`${t('pages.migration.progress')} (${status.kind})`}</span>
                      <span dir="ltr" className="tw:tabular-nums">
                        {`${status.sent}/${status.total}`}
                      </span>
                    </div>
                    <Progress value={pct} aria-label={t('pages.migration.progress')} />
                  </CardContent>
                )}
              </Card>

              <div className="tw:grid tw:gap-4 tw:md:grid-cols-2">
                <Step
                  n={1}
                  title={t('pages.migration.s1')}
                  hint={t('pages.migration.announceHint')}
                >
                  <Textarea
                    rows={2}
                    maxLength={500}
                    aria-label={t('pages.migration.note')}
                    value={note}
                    placeholder={t('pages.migration.note')}
                    onChange={(e) => setNote(e.target.value)}
                  />
                  <Button
                    variant="destructive"
                    loading={busy}
                    disabled={status?.running}
                    onClick={() => broadcast('announce')}
                  >
                    <Megaphone aria-hidden />
                    {t('pages.migration.announce')}
                  </Button>
                </Step>
                <Step n={2} title={t('pages.migration.s2')}>
                  <Button onClick={exportDb}>
                    <CloudDownload aria-hidden />
                    {t('pages.migration.export')}
                  </Button>
                </Step>
                <Step n={3} title={t('pages.migration.s3')} hint={t('pages.migration.importHint')}>
                  <Button variant="outline" loading={busy} onClick={importDb}>
                    <CloudUpload aria-hidden />
                    {t('pages.migration.importBtn')}
                  </Button>
                </Step>
                <Step n={4} title={t('pages.migration.s4')} hint={t('pages.migration.restoreHint')}>
                  <Button
                    loading={busy}
                    disabled={status?.running}
                    onClick={() => broadcast('restore')}
                  >
                    <CirclePlay aria-hidden />
                    {t('pages.migration.restore')}
                  </Button>
                </Step>
              </div>

              <Card>
                <CardHeader
                  title={t('pages.migration.fTitle')}
                  description={t('pages.migration.fHint')}
                />
                <CardContent className="tw:flex tw:flex-col tw:gap-4">
                  <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-4">
                    <Select
                      aria-label={t('pages.migration.fCountry')}
                      className="tw:min-w-36 tw:whitespace-nowrap"
                      placeholder={t('pages.migration.fCountry')}
                      value={country}
                      options={countries.map((c) => ({ value: c, label: c.toUpperCase() }))}
                      onValueChange={(c) => saveFilter({ country: c, auto })}
                    />
                    <label className="tw:flex tw:cursor-pointer tw:items-center tw:gap-2 tw:text-sm">
                      <Switch
                        checked={auto}
                        disabled={!country}
                        onCheckedChange={(a) => saveFilter({ country, auto: a })}
                      />
                      {t('pages.migration.fAuto')}
                    </label>
                    <Button
                      variant="outline"
                      loading={checking}
                      disabled={!country}
                      onClick={checkNow}
                    >
                      <Radar aria-hidden />
                      {t('pages.migration.fCheck')}
                    </Button>
                  </div>
                  {result ? (
                    <div className="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
                      <Badge variant={result.blocked ? 'destructive' : 'success'}>
                        {result.blocked ? <CircleX aria-hidden /> : <CircleCheck aria-hidden />}
                        {`${result.country.toUpperCase()} · ${
                          result.blocked ? t('pages.migration.fBlocked') : t('pages.migration.fOk')
                        }`}
                      </Badge>
                      {(result.targets ?? []).map((tg) => (
                        <Badge key={tg.port} variant="outline">
                          <span dir="ltr">{`${tg.port}: ${tg.up}/${tg.total}`}</span>
                        </Badge>
                      ))}
                      <span className="tw:text-sm tw:text-muted-foreground">
                        {`${t('pages.migration.fLast')}: ${new Date(result.checkedAt).toLocaleString()}`}
                      </span>
                    </div>
                  ) : (
                    <span className="tw:text-sm tw:text-muted-foreground">
                      {t('pages.migration.fNone')}
                    </span>
                  )}
                </CardContent>
              </Card>
            </div>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
