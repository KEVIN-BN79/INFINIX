import { lazy, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { QrcodeOutlined, UserAddOutlined } from '@ant-design/icons';

import { HttpUtil, IntlUtil } from '@/utils';
import { keys } from '@/api/queryKeys';
import { useClientRecords } from '@/api/queries/useClientOptions';
import { useDatepicker } from '@/hooks/useDatepicker';
import { useClients } from '@/hooks/useClients';
import { LazyMount } from '@/components/utility';
import ClientTrafficCell from '@/components/clients/ClientTrafficCell';
import type { ClientRecord } from '@/schemas/client';
import type { TunnelKind } from '@/pages/openvpn/tunnel';

const ClientFormModal = lazy(() => import('@/pages/clients/ClientFormModal'));
const ClientQrModal = lazy(() => import('@/pages/clients/ClientQrModal'));
const NO_INBOUNDS = {};
const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } } as const;

interface TunnelUsersProps {
  kind: TunnelKind;
  /** Emails in this server's client list. */
  emails: string[];
}

/** The clients of one tunnel server, and "add user" for an OpenVPN/L2TP-only client. */
export default function TunnelUsers({ kind, emails }: TunnelUsersProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { datepicker } = useDatepicker();
  const { data: records = [], isFetching } = useClientRecords();
  const [formOpen, setFormOpen] = useState(false);
  const { subSettings } = useClients({ list: false });
  const [qrClient, setQrClient] = useState<ClientRecord | null>(null);

  const rows = useMemo(() => {
    const allowed = new Set(emails.map((e) => e.toLowerCase()));
    return records.filter((r) => allowed.has(r.email.toLowerCase()));
  }, [records, emails]);

  const columns: ColumnsType<ClientRecord> = [
    { title: t('pages.clients.email'), dataIndex: 'email', key: 'email' },
    {
      title: t('pages.clients.traffic'),
      key: 'traffic',
      width: 260,
      render: (_v, r) => (
        <ClientTrafficCell
          up={r.traffic?.up}
          down={r.traffic?.down}
          total={r.totalGB}
          enabled={r.enable}
          compact
        />
      ),
    },
    {
      title: t('pages.clients.expiryTime'),
      key: 'expiryTime',
      render: (_v, r) =>
        (r.expiryTime ?? 0) > 0 ? IntlUtil.formatDate(r.expiryTime ?? 0, datepicker) : '∞',
    },
    {
      title: t('status'),
      key: 'enable',
      render: (_v, r) =>
        r.enable ? (
          <Tag color="success">{t('enabled')}</Tag>
        ) : (
          <Tag color="error">{t('disabled')}</Tag>
        ),
    },
    {
      title: t('subscription.title'),
      key: 'sub',
      render: (_v, r) => (
        <Tooltip title={t('qrCode')}>
          <Button
            type="text"
            aria-label={`${t('qrCode')} ${r.email}`}
            icon={<QrcodeOutlined aria-hidden />}
            onClick={() => setQrClient(r)}
          />
        </Tooltip>
      ),
    },
  ];

  async function save(payload: unknown) {
    const msg = await HttpUtil.post('/panel/api/clients/add', payload, JSON_HEADERS);
    if (msg?.success) {
      await queryClient.invalidateQueries({ queryKey: keys.clients.all() });
      await queryClient.invalidateQueries({ queryKey: keys.settings.all() });
    }
    return msg;
  }

  return (
    <Card
      title={t('pages.openvpn.users')}
      extra={
        <Button
          type="primary"
          icon={<UserAddOutlined aria-hidden />}
          onClick={() => setFormOpen(true)}
        >
          {t('pages.openvpn.addUser')}
        </Button>
      }
    >
      <Table
        rowKey="email"
        size="small"
        loading={isFetching}
        columns={columns}
        dataSource={rows}
        pagination={{ pageSize: 20, hideOnSinglePage: true }}
        scroll={{ x: 'max-content' }}
      />
      <LazyMount when={formOpen}>
        <ClientFormModal
          open={formOpen}
          mode="add"
          client={null}
          inbounds={[]}
          initialTunnel={{ [kind]: true }}
          save={save}
          onOpenChange={setFormOpen}
        />
      </LazyMount>
      <LazyMount when={qrClient !== null}>
        <ClientQrModal
          open={qrClient !== null}
          client={qrClient}
          inboundsById={NO_INBOUNDS}
          subSettings={subSettings}
          onOpenChange={(open) => !open && setQrClient(null)}
        />
      </LazyMount>
    </Card>
  );
}
