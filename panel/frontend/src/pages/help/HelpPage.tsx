import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Collapse, ConfigProvider, Input, Layout, Typography } from 'antd';
import { SearchOutlined } from '@ant-design/icons';

import { useTheme } from '@/hooks/useTheme';
import AppSidebar from '@/layouts/AppSidebar';
import '@/pages/settings/SettingsPage.css';

// One entry per panel area, in sidebar order; text lives in pages.help.sections.<id>.
export const HELP_SECTIONS = [
  'start',
  'appearance',
  'dashboard',
  'trafficMap',
  'inbounds',
  'openvpn',
  'l2tp',
  'clients',
  'groups',
  'nodes',
  'hosts',
  'shop',
  'shopTeam',
  'outbounds',
  'routing',
  'directCountries',
  'xray',
  'settings',
  'subscription',
  'telegram',
  'backup',
  'migration',
  'decoy',
  'security',
  'apiDocs',
] as const;

/** A guide to every part of the panel, searchable, in the panel's language. */
export default function HelpPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [query, setQuery] = useState('');
  useEffect(() => {
    document.getElementById('content-layout')?.scrollTo(0, 0);
  }, []);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return HELP_SECTIONS.map((id) => ({
      key: id,
      title: t(`pages.help.sections.${id}.title`),
      body: t(`pages.help.sections.${id}.body`),
    }))
      .filter((s) => !q || s.title.toLowerCase().includes(q) || s.body.toLowerCase().includes(q))
      .map((s) => ({
        key: s.key,
        label: <strong>{s.title}</strong>,
        children: (
          <Typography.Paragraph style={{ whiteSpace: 'pre-line', marginBottom: 0 }}>
            {s.body}
          </Typography.Paragraph>
        ),
      }));
  }, [query, t]);

  const pageClass = ['settings-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');

  return (
    <ConfigProvider theme={antdThemeConfig}>
      <Layout className={pageClass}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Card title={t('pages.help.title')}>
              <Typography.Paragraph>{t('pages.help.intro')}</Typography.Paragraph>
              <Input
                allowClear
                prefix={<SearchOutlined aria-hidden />}
                placeholder={t('pages.help.search')}
                aria-label={t('pages.help.search')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{ marginBottom: 16 }}
              />
              <Collapse items={items} defaultActiveKey={['start']} />
            </Card>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
