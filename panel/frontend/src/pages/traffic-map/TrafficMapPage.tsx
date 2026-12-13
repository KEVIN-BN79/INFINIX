import { useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
  Alert,
  Button,
  Card,
  ConfigProvider,
  Empty,
  Input,
  Layout,
  Result,
  Segmented,
  Spin,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  CloudServerOutlined,
  ClusterOutlined,
  GlobalOutlined,
  ImportOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  SearchOutlined,
} from '@ant-design/icons';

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
  inbound: <ImportOutlined aria-hidden />,
  server: <CloudServerOutlined aria-hidden />,
  internet: <GlobalOutlined aria-hidden />,
  node: <ClusterOutlined aria-hidden />,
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

  const { topology, log, fetched, fetchError, refetch, outboundStatsOff } = useTrafficMap(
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
        trigger={['hover', 'focus']}
        title={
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
            <Tag key={c.email}>
              <bdi>{c.email}</bdi>
              <span
                className="tm-mono"
                dir="ltr"
              >{`${c.shared ? '~' : ''}${size(rateSum(c))}`}</span>
            </Tag>
          ))}
          {row.clientCount > VISIBLE_CLIENTS && (
            <span dir="ltr">{`+${row.clientCount - VISIBLE_CLIENTS}`}</span>
          )}
        </button>
      </Tooltip>
    );
  };

  const columns: TableColumnsType<LogRow> = [
    {
      title: t('pages.clients.time'),
      dataIndex: 'time',
      width: 110,
      render: (time: number) => (
        <span className="tm-mono" dir="ltr">
          {new Date(time).toLocaleTimeString('en-GB')}
        </span>
      ),
    },
    {
      title: t('pages.trafficMap.tunnel'),
      key: 'tunnel',
      width: 170,
      ellipsis: true,
      render: (_, row) => <bdi>{labels.get(`${row.scope}:${row.tag}`)?.name}</bdi>,
    },
    {
      title: t('menu.clients'),
      key: 'clients',
      render: (_, row) => renderClients(row),
    },
    {
      title: t('pages.trafficMap.direction'),
      dataIndex: 'scope',
      width: 130,
      render: (value: LogScope) => (
        <span className={`tm-scope tm-scope-${value}`}>{scopeNames[value]}</span>
      ),
    },
    {
      title: t('pages.trafficMap.destination'),
      key: 'target',
      width: 170,
      ellipsis: true,
      render: (_, row) => (
        <bdi>{placeName(labels.get(`${row.scope}:${row.tag}`)?.target ?? '')}</bdi>
      ),
    },
    {
      title: t('pages.inbounds.traffic'),
      key: 'size',
      width: 210,
      render: (_, row) => (
        <span className="tm-mono" dir="ltr">
          {`↑ ${SizeFormatter.sizeFormat(row.up)}  ↓ ${SizeFormatter.sizeFormat(row.down)}`}
        </span>
      ),
    },
    {
      title: t('pages.inbounds.speed'),
      key: 'speed',
      width: 130,
      render: (_, row) => (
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
      {column.items.length === 0 && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('noData')} />
      )}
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
                  extra={
                    <Button type="primary" onClick={() => refetch()}>
                      {t('refresh')}
                    </Button>
                  }
                />
              ) : (
                <div className="tm-page">
                  {outboundStatsOff && (
                    <Alert
                      type="warning"
                      showIcon
                      title={t('pages.trafficMap.statsOff')}
                      description={t('pages.trafficMap.statsOffDesc')}
                      action={
                        <Button size="small" onClick={() => navigate('/xray#basic')}>
                          {t('pages.trafficMap.openStats')}
                        </Button>
                      }
                    />
                  )}

                  <Card
                    size="small"
                    title={t('menu.trafficMap')}
                    extra={
                      <div className="tm-tools">
                        <Input
                          allowClear
                          prefix={<SearchOutlined aria-hidden />}
                          placeholder={t('search')}
                          aria-label={t('search')}
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                        />
                        <Button
                          icon={
                            paused ? (
                              <PlayCircleOutlined aria-hidden />
                            ) : (
                              <PauseCircleOutlined aria-hidden />
                            )
                          }
                          onClick={() => setPaused((value) => !value)}
                        >
                          {paused ? t('pages.trafficMap.resume') : t('pages.trafficMap.pause')}
                        </Button>
                      </div>
                    }
                    styles={{ body: { padding: 0 } }}
                  >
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
                              <CloudServerOutlined aria-hidden />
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

                  <Card
                    size="small"
                    title={
                      <span className="tm-log-title">
                        {t('pages.trafficMap.liveLog')}
                        <Tag>{rows.length}</Tag>
                      </span>
                    }
                    extra={
                      <Segmented
                        size="small"
                        value={scope}
                        onChange={setScope}
                        options={[
                          { value: 'all' as const, label: t('all') },
                          { value: 'inbound' as const, label: scopeNames.inbound },
                          { value: 'outbound' as const, label: scopeNames.outbound },
                          { value: 'node' as const, label: scopeNames.node },
                        ]}
                      />
                    }
                    styles={{ body: { padding: 0 } }}
                  >
                    <Table
                      size="small"
                      rowKey="key"
                      columns={columns}
                      dataSource={rows}
                      pagination={false}
                      scroll={{ x: 1240, y: 360 }}
                      rowClassName={(row) => (row.time === newest ? 'tm-row-new' : '')}
                      locale={{ emptyText: t('noData') }}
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
