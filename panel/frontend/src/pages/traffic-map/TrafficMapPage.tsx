import { useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ConfigProvider, Layout, Result, Spin } from 'antd';
import { CirclePause, CirclePlay, Eraser, Globe, LogIn, Network, Server } from 'lucide-react';

import { Alert } from '@/components/shadcn/alert';
import { Badge } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { Card, CardHeader } from '@/components/shadcn/card';
import { Segmented } from '@/components/shadcn/controls';
import { DataTable } from '@/components/shadcn/data-table';
import type { Column as TableColumn } from '@/components/shadcn/data-table';
import { SearchInput } from '@/components/shadcn/input';
import { Tooltip } from '@/components/shadcn/overlay';
import { useTheme } from '@/hooks/useTheme';
import AppSidebar from '@/layouts/AppSidebar';
import { TRAFFIC_POLL_INTERVAL_S } from '@/lib/traffic/poll-interval';
import { SizeFormatter } from '@/utils';

import FlowCanvas, { HUB_ID } from './FlowCanvas';
import type { FlowEdge } from './FlowCanvas';
import RateText from './RateText';
import { INTERNET, rateSum } from './topology';
import type { Column, FlowItem, LogRow, LogScope } from './topology';
import { useTrafficMap } from './useTrafficMap';
import './TrafficMapPage.css';

const DARK_COLORS = { in: '#2dd4d4', out: '#f7b84b', idle: '#4b4a52' };
const LIGHT_COLORS = { in: '#0b8494', out: '#c2620a', idle: '#c3c0bd' };

const VISIBLE_CLIENTS = 3;

const ICONS: Record<FlowItem['kind'], ReactNode> = {
  inbound: <LogIn aria-hidden size={16} />,
  server: <Server aria-hidden size={16} />,
  internet: <Globe aria-hidden size={16} />,
  node: <Network aria-hidden size={16} />,
};

export default function TrafficMapPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [search, setSearch] = useState('');
  const [paused, setPaused] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [scope, setScope] = useState<LogScope | 'all'>('all');
  const boardRef = useRef<HTMLDivElement>(null);

  const { topology, log, clearLog, fetched, fetchError, refetch, outboundStatsOff } = useTrafficMap(
    search,
    paused,
  );
  const { left, right, inRate, outRate, labels } = topology;
  const colors = isDark ? DARK_COLORS : LIGHT_COLORS;

  const edges = useMemo<FlowEdge[]>(() => {
    const toEdge = (side: 'in' | 'out') => (item: FlowItem) => ({
      id: item.id,
      side,
      rate: item.rate,
      tunneled: item.tunneled,
    });
    return [...left.items.map(toEdge('in')), ...right.items.map(toEdge('out'))];
  }, [left, right]);

  const rows = useMemo(
    () =>
      log.filter(
        (row) => (scope === 'all' || row.scope === scope) && labels.has(`${row.scope}:${row.tag}`),
      ),
    [log, scope, labels],
  );
  const newest = log[0]?.time;

  const placeName = (name: string) => {
    if (name === '') return t('pages.trafficMap.thisServer');
    return name === INTERNET ? t('pages.trafficMap.internet') : name;
  };
  const scopeNames: Record<LogScope, string> = {
    inbound: t('menu.inbounds'),
    outbound: t('menu.outbounds'),
    node: t('menu.nodes'),
  };

  const renderClients = (row: LogRow) => {
    if (row.clientCount === 0) return <span className="tm-no-client">—</span>;
    const size = (bytes: number) => SizeFormatter.sizeFormat(bytes);
    return (
      <Tooltip
        content={
          <div className="tm-client-tip">
            {row.clients.map((c) => (
              <div key={c.email} className="tm-client-line">
                <bdi>{c.email}</bdi>
                <span className="tm-mono" dir="ltr">
                  {`${c.shared ? '~' : ''}↑ ${size(c.up)}  ↓ ${size(c.down)}`}
                </span>
              </div>
            ))}
            {row.clientCount > row.clients.length && (
              <div>
                {t('pages.trafficMap.more', { count: row.clientCount - row.clients.length })}
              </div>
            )}
            {row.clients.some((c) => c.shared) && <div>{t('pages.trafficMap.sharedClient')}</div>}
          </div>
        }
      >
        <button type="button" className="tm-clients">
          {row.clients.slice(0, VISIBLE_CLIENTS).map((c) => (
            <Badge key={c.email}>
              <bdi>{c.email}</bdi>
              <span
                className="tm-mono"
                dir="ltr"
              >{`${c.shared ? '~' : ''}${size(rateSum(c))}`}</span>
            </Badge>
          ))}
          {row.clientCount > VISIBLE_CLIENTS && (
            <span dir="ltr">{`+${row.clientCount - VISIBLE_CLIENTS}`}</span>
          )}
        </button>
      </Tooltip>
    );
  };

  const columns: TableColumn<LogRow>[] = [
    {
      title: t('pages.clients.time'),
      key: 'time',
      width: 110,
      render: ({ time }) => (
        <span className="tm-mono" dir="ltr">
          {new Date(time).toLocaleTimeString('en-GB')}
        </span>
      ),
    },
    {
      title: t('pages.trafficMap.tunnel'),
      key: 'tunnel',
      width: 170,
      render: (row) => <bdi className="tm-cut">{labels.get(`${row.scope}:${row.tag}`)?.name}</bdi>,
    },
    {
      title: t('menu.clients'),
      key: 'clients',
      render: (row) => renderClients(row),
    },
    {
      title: t('pages.trafficMap.direction'),
      key: 'scope',
      width: 130,
      render: ({ scope: value }) => (
        <span className={`tm-scope tm-scope-${value}`}>{scopeNames[value]}</span>
      ),
    },
    {
      title: t('pages.trafficMap.destination'),
      key: 'target',
      width: 170,
      render: (row) => (
        <bdi className="tm-cut">
          {placeName(labels.get(`${row.scope}:${row.tag}`)?.target ?? '')}
        </bdi>
      ),
    },
    {
      title: t('pages.inbounds.traffic'),
      key: 'size',
      width: 210,
      render: (row) => (
        <span className="tm-mono" dir="ltr">
          {`↑ ${SizeFormatter.sizeFormat(row.up)}  ↓ ${SizeFormatter.sizeFormat(row.down)}`}
        </span>
      ),
    },
    {
      title: t('pages.inbounds.speed'),
      key: 'speed',
      width: 130,
      render: (row) => (
        <span className="tm-mono" dir="ltr">
          {SizeFormatter.speedFormat(rateSum(row) / TRAFFIC_POLL_INTERVAL_S)}
        </span>
      ),
    },
  ];

  const renderNodeStatus = (node: NonNullable<FlowItem['node']>, named: boolean) => {
    const online = node.status === 'online';
    return (
      <span className={`tm-node ${online ? 'is-online' : 'is-offline'}`}>
        <span className="tm-node-dot" aria-hidden />
        {named && <bdi>{node.name}</bdi>}
        <span>{online ? t('online') : t('offline')}</span>
        {online && node.latencyMs > 0 && <span dir="ltr">{`${node.latencyMs} ms`}</span>}
      </span>
    );
  };

  const renderCard = (item: FlowItem, index: number, side: 'in' | 'out') => {
    const active = rateSum(item.rate) > 0;
    const title = item.kind === 'internet' ? placeName(INTERNET) : item.title;
    const detail = item.kind === 'inbound' ? item.subtitle : item.tags.join(' · ');
    return (
      <div
        key={item.id}
        data-flow={item.id}
        className={`tm-card tm-card-${side}${active ? ' is-active' : ''}`}
        style={{ '--tm-delay': `${index * 35}ms` } as CSSProperties}
        onMouseEnter={() => setHighlight(item.id)}
        onMouseLeave={() => setHighlight(null)}
      >
        <span className="tm-icon">{ICONS[item.kind]}</span>
        <div className="tm-card-body">
          <div className="tm-title" title={title}>
            <bdi>{title}</bdi>
          </div>
          <div className="tm-detail" title={detail}>
            <bdi>{item.tunneled ? detail : t('pages.trafficMap.noTunnel')}</bdi>
          </div>
          {item.node && renderNodeStatus(item.node, item.kind !== 'node')}
          <RateText rate={item.tunneled ? item.rate : (item.node?.rate ?? item.rate)} />
        </div>
      </div>
    );
  };

  const renderColumn = (column: Column, side: 'in' | 'out', title: string) => (
    <section className="tm-column" aria-label={title}>
      <h2 className="tm-column-title">{title}</h2>
      {column.items.map((item, index) => renderCard(item, index, side))}
      {column.items.length === 0 && <div className="tm-more">{t('noData')}</div>}
      {column.hidden > 0 && (
        <div className="tm-more">{t('pages.trafficMap.more', { count: column.hidden })}</div>
      )}
    </section>
  );

  const hubActive = !paused && rateSum(inRate) + rateSum(outRate) > 0;
  const pageClass = ['traffic-map-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');

  return (
    <ConfigProvider theme={antdThemeConfig}>
      <Layout
        className={pageClass}
        style={{ '--tm-in': colors.in, '--tm-out': colors.out } as CSSProperties}
      >
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Spin
              aria-live="off"
              spinning={!fetched}
              delay={200}
              description={t('loading')}
              size="large"
            >
              {!fetched ? (
                <div className="loading-spacer" />
              ) : fetchError ? (
                <Result
                  status="error"
                  title={t('somethingWentWrong')}
                  subTitle={fetchError}
                  extra={<Button onClick={() => refetch()}>{t('refresh')}</Button>}
                />
              ) : (
                <div className="tm-page">
                  {outboundStatsOff && (
                    <Alert
                      tone="warning"
                      title={t('pages.trafficMap.statsOff')}
                      action={
                        <Button variant="outline" size="sm" onClick={() => navigate('/xray#basic')}>
                          {t('pages.trafficMap.openStats')}
                        </Button>
                      }
                    >
                      {t('pages.trafficMap.statsOffDesc')}
                    </Alert>
                  )}

                  <Card>
                    <CardHeader
                      title={t('menu.trafficMap')}
                      action={
                        <>
                          <SearchInput
                            className="tw:w-52"
                            placeholder={t('search')}
                            aria-label={t('search')}
                            clearLabel={t('clear')}
                            value={search}
                            onValueChange={setSearch}
                          />
                          <Button variant="outline" onClick={() => setPaused((value) => !value)}>
                            {paused ? <CirclePlay aria-hidden /> : <CirclePause aria-hidden />}
                            {paused ? t('pages.trafficMap.resume') : t('pages.trafficMap.pause')}
                          </Button>
                        </>
                      }
                    />
                    <div className="tm-scroll" dir="ltr">
                      <div className="tm-board" ref={boardRef}>
                        <FlowCanvas
                          boardRef={boardRef}
                          edges={edges}
                          highlight={highlight}
                          paused={paused}
                          colors={colors}
                        />
                        {renderColumn(left, 'in', t('menu.inbounds'))}
                        <div className="tm-hub-cell">
                          <div
                            data-flow={HUB_ID}
                            className={`tm-hub${hubActive ? ' is-active' : ''}`}
                          >
                            <span className="tm-hub-icon">
                              <Server aria-hidden size={24} />
                            </span>
                            <strong>{t('pages.trafficMap.thisServer')}</strong>
                            <div className="tm-hub-row">
                              <span>{t('menu.inbounds')}</span>
                              <RateText rate={inRate} />
                            </div>
                            <div className="tm-hub-row tm-hub-out">
                              <span>{t('menu.outbounds')}</span>
                              <RateText rate={outRate} />
                            </div>
                          </div>
                        </div>
                        {renderColumn(right, 'out', t('pages.trafficMap.servers'))}
                      </div>
                    </div>
                  </Card>

                  <Card className="tw:overflow-hidden">
                    <CardHeader
                      title={
                        <>
                          {t('pages.trafficMap.liveLog')}
                          <Badge>{rows.length}</Badge>
                        </>
                      }
                      action={
                        <>
                          <Segmented
                            aria-label={t('pages.trafficMap.direction')}
                            value={scope}
                            onValueChange={setScope}
                            options={[
                              { value: 'all' as const, label: t('all') },
                              { value: 'inbound' as const, label: scopeNames.inbound },
                              { value: 'outbound' as const, label: scopeNames.outbound },
                              { value: 'node' as const, label: scopeNames.node },
                            ]}
                          />
                          <Button variant="outline" disabled={log.length === 0} onClick={clearLog}>
                            <Eraser aria-hidden />
                            {t('clear')}
                          </Button>
                        </>
                      }
                    />
                    <DataTable
                      rowKey={(row) => row.key}
                      columns={columns}
                      rows={rows}
                      maxHeight={400}
                      minWidth={1240}
                      rowClassName={(row) => (row.time === newest ? 'tm-row-new' : undefined)}
                    />
                  </Card>
                </div>
              )}
            </Spin>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
