import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, ConfigProvider, Layout, Tabs, Typography, message } from 'antd';
import type { TabsProps } from 'antd';
import {
  ApiOutlined,
  AppstoreOutlined,
  ClockCircleOutlined,
  CloudDownloadOutlined,
  CustomerServiceOutlined,
  LinkOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';

import { ClipboardManager, LanguageManager } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { useTheme } from '@/hooks/useTheme';
import { RTL_LANGUAGES } from '@/i18n/react';
import SubAppsTab from './SubAppsTab';
import SubConfigsTab from './SubConfigsTab';
import SubHeader from './SubHeader';
import SubHero from './SubHero';
import SubLinksTab from './SubLinksTab';
import { buildSubApps, daysUntil, detectPlatform, resolveSubStatus } from './subPageModel';
import BrandAside from '@/components/brand/BrandAside';
import L2TPDetails, { type L2TPLogin } from '@/pages/l2tp/L2TPDetails';
import './SubPage.css';

const subData = window.__SUB_PAGE_DATA__ || {};

const sId = subData.sId || '';
const subUrl = subData.subUrl || '';
const subJsonUrl = subData.subJsonUrl || '';
const subClashUrl = subData.subClashUrl || '';
const subFormat = subData.subFormat || 'raw';
const subTitle = subData.subTitle || '';
const subSupportUrl = subData.subSupportUrl || '';
const updateHours = Number(subData.subUpdates || 0);
const announce = subData.announce || '';
const openvpnUrl = subData.openvpnUrl || '';
const openvpnUsername = subData.openvpnUsername || '';
const openvpnPassword = subData.openvpnPassword || '';
const l2tp: L2TPLogin | null = subData.l2tpUsername
  ? {
      server: subData.l2tpServer || '',
      port: Number(subData.l2tpPort || 0),
      psk: subData.l2tpPsk || '',
      allowPlain: !!subData.l2tpAllowPlain,
      username: subData.l2tpUsername,
      password: subData.l2tpPassword || '',
    }
  : null;
const links: string[] = Array.isArray(subData.links) ? subData.links : [];
// An OpenVPN/L2TP-only client has no links: show only its OpenVPN and L2TP tabs.
const tunnelOnly = links.length === 0 && (!!openvpnUrl || !!l2tp);
const linkEmails: string[] = Array.isArray(subData.emails) ? subData.emails : [];
const linkRemarks: string[] = Array.isArray(subData.linkRemarks) ? subData.linkRemarks : [];
const totalByte = Number(subData.totalByte || 0);
const usedByte =
  Number(subData.usedByte || 0) ||
  Number(subData.downloadByte || 0) + Number(subData.uploadByte || 0);
const expireMs = Number(subData.expire || 0) * 1000;
const clientEmail = [...new Set(linkEmails.filter(Boolean))].join(', ');
const loadedAt = Date.now();

const heroData = {
  status: resolveSubStatus({ enabled: !!subData.enabled, usedByte, totalByte, expireMs }, loadedAt),
  daysLeft: daysUntil(expireMs, loadedAt),
  usedByte,
  totalByte,
  expireMs,
  lastOnlineMs: Number(subData.lastOnline || 0),
  download: subData.download || '0',
  upload: subData.upload || '0',
  used: subData.used || '0',
  total: subData.total || '∞',
  remained: subData.remained || '',
  datepicker: subData.datepicker || 'gregorian',
};

const apps = buildSubApps({ subUrl, sId, subTitle });
const initialPlatform = detectPlatform(navigator.userAgent);

export default function SubPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);
  const [lang, setLang] = useState<string>(() => LanguageManager.getLanguage('subscription'));

  const onLangChange = useCallback((next: string) => {
    setLang(next);
    LanguageManager.setLanguage(next, 'subscription');
  }, []);

  const copy = useCallback(
    async (value: string, toast?: string) => {
      if (!value) return;
      const ok = await ClipboardManager.copyText(value);
      if (ok) messageApi.success(toast ?? t('copied'));
    },
    [t, messageApi],
  );

  const open = useCallback((url: string) => {
    if (url) window.open(url, '_blank');
  }, []);

  const tabs = useMemo(() => {
    const items: NonNullable<TabsProps['items']> = [];
    if (!tunnelOnly && (subUrl || subJsonUrl || subClashUrl)) {
      items.push({
        key: 'subscription',
        icon: <LinkOutlined aria-hidden />,
        label: t('subscription.tabLinks'),
        children: (
          <SubLinksTab
            subUrl={subUrl}
            subJsonUrl={subJsonUrl}
            subClashUrl={subClashUrl}
            format={subFormat}
            onCopy={copy}
          />
        ),
      });
    }
    if (subUrl && !tunnelOnly) {
      items.push({
        key: 'apps',
        icon: <AppstoreOutlined aria-hidden />,
        label: t('subscription.tabApps'),
        children: <SubAppsTab apps={apps} initialPlatform={initialPlatform} onOpen={open} />,
      });
    }
    if (links.length > 0) {
      items.push({
        key: 'configs',
        icon: <UnorderedListOutlined aria-hidden />,
        label: (
          <>
            {t('subscription.tabConfigs')}
            <span className="sub-tab-count">{links.length}</span>
          </>
        ),
        children: <SubConfigsTab links={links} linkRemarks={linkRemarks} onCopy={copy} />,
      });
    }
    if (openvpnUrl) {
      items.push({
        key: 'openvpn',
        icon: <CloudDownloadOutlined aria-hidden />,
        label: t('subscription.tabOpenvpn'),
        children: (
          <div style={{ display: 'grid', gap: 12, justifyItems: 'start', padding: '8px 0' }}>
            <Typography.Text type="secondary">{t('subscription.openvpnHint')}</Typography.Text>
            <Typography.Text>
              {t('username')}:{' '}
              <Typography.Text code copyable>
                {openvpnUsername}
              </Typography.Text>
            </Typography.Text>
            <Typography.Text>
              {t('password')}:{' '}
              <Typography.Text code copyable>
                {openvpnPassword}
              </Typography.Text>
            </Typography.Text>
            <Button
              type="primary"
              icon={<CloudDownloadOutlined aria-hidden />}
              href={openvpnUrl}
              download
            >
              {t('subscription.openvpnDownload')}
            </Button>
          </div>
        ),
      });
    }
    if (l2tp) {
      items.push({
        key: 'l2tp',
        icon: <ApiOutlined aria-hidden />,
        label: 'L2TP',
        children: (
          <div style={{ padding: '8px 0' }}>
            <L2TPDetails info={l2tp} />
          </div>
        ),
      });
    }
    return items;
  }, [t, copy, open]);

  const direction = RTL_LANGUAGES.has(lang) ? 'rtl' : 'ltr';
  const pageClass = ['subscription-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');

  return (
    <ConfigProvider theme={antdThemeConfig} direction={direction}>
      {messageContextHolder}
      <Layout className={pageClass} dir={direction}>
        <div className="sub-split">
          <BrandAside className="sub-aside" />
          <Layout.Content className="sub-content">
            <Card className="sub-card">
              <SubHeader
                title={subTitle}
                sId={sId}
                email={clientEmail}
                lang={lang}
                onLangChange={onLangChange}
              />
              {announce && <Alert type="info" showIcon title={announce} className="sub-announce" />}
              <SubHero {...heroData} lang={lang} />
              {tabs.length > 0 && <Tabs className="sub-tabs" tabBarGutter={24} items={tabs} />}
              {(updateHours > 0 || subSupportUrl) && (
                <footer className="sub-footer">
                  {updateHours > 0 && (
                    <span>
                      <ClockCircleOutlined aria-hidden />
                      {t('subscription.updateInterval', { hours: updateHours })}
                    </span>
                  )}
                  {subSupportUrl && (
                    <a href={subSupportUrl} target="_blank" rel="noopener noreferrer">
                      <CustomerServiceOutlined aria-hidden />
                      {t('subscription.support')}
                    </a>
                  )}
                </footer>
              )}
            </Card>
          </Layout.Content>
        </div>
      </Layout>
    </ConfigProvider>
  );
}
