import { lazy, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, Input, Modal, Space, Table, Tag, Tooltip } from 'antd';
import { useNavigate } from 'react-router';
import type { ColumnsType } from 'antd/es/table';
import {
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  QrcodeOutlined,
  UserAddOutlined,
} from '@ant-design/icons';

import { HttpUtil, IntlUtil } from '@/utils';
import { keys } from '@/api/queryKeys';
import { useClientRecords } from '@/api/queries/useClientOptions';
import { useDatepicker } from '@/hooks/useDatepicker';
import { useClients } from '@/hooks/useClients';
import { useInboundOptions } from '@/api/queries/useInboundOptions';
import { LazyMount } from '@/components/utility';
import ClientTrafficCell from '@/components/clients/ClientTrafficCell';
import type { ClientRecord, InboundOption } from '@/schemas/client';
import type { TunnelKind } from '@/pages/openvpn/tunnel';

const ClientFormModal = lazy(() => import('@/pages/clients/ClientFormModal'));
const ClientQrModal = lazy(() => import('@/pages/clients/ClientQrModal'));
const TunnelLoginModal = lazy(() => import('@/pages/openvpn/TunnelLoginModal'));
const KIND_LABEL: Record<TunnelKind, string> = { openvpn: 'OpenVPN', l2tp: 'L2TP' };
const NO_INBOUND_OPTIONS: InboundOption[] = [];
const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } } as const;

interface TunnelUsersProps {
  kind: TunnelKind;
  /** Emails in this server's client list. */
  emails: string[];
  /** Emails in the other tunnel server's list, to tell a shared client apart. */
  otherEmails: string[];
}

/** The clients of one tunnel server, and "add user" for an OpenVPN/L2TP-only client. */
export default function TunnelUsers({ kind, emails, otherEmails }: TunnelUsersProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { datepicker } = useDatepicker();
  const { data: records = [], isFetching } = useClientRecords();
  const [formOpen, setFormOpen] = useState(false);
  const { subSettings } = useClients({ list: false });
  const { data: inbounds = NO_INBOUND_OPTIONS } = useInboundOptions();
  const inboundsById = useMemo(
    () => Object.fromEntries(inbounds.map((ib) => [ib.id, ib])),
    [inbounds],
  );
  const [qrClient, setQrClient] = useState<ClientRecord | null>(null);
  const [loginEmail, setLoginEmail] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const [modal, modalContextHolder] = Modal.useModal();

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: keys.clients.all() });
    await queryClient.invalidateQueries({ queryKey: keys.settings.all() });
  }

  async function removeHere(email: string) {
    const msg = await HttpUtil.post(`/panel/api/setting/${kind}ClientSet`, {
      email,
      enabled: 'false',
    });
    if (msg?.success) await refresh();
  }

  async function removeEverywhere(email: string) {
    const msg = await HttpUtil.post(`/panel/api/clients/del/${encodeURIComponent(email)}`);
    if (msg?.success) await refresh();
  }

  // Deleting here drops only this server's access; a client with more asks first.
  async function onDelete(r: ClientRecord) {
    const full = await HttpUtil.get(
      `/panel/api/clients/get/${encodeURIComponent(r.email)}`,
      undefined,
      {
        silent: true,
      },
    );
    const inboundIds = (full?.obj as { inboundIds?: number[] } | null)?.inboundIds ?? [];
    const lower = r.email.toLowerCase();
    const shared = inboundIds.length > 0 || otherEmails.some((e) => e.toLowerCase() === lower);
    if (!shared) {
      modal.confirm({
        title: t('pages.clients.deleteConfirmTitle', { email: r.email }),
        content: t('pages.clients.deleteConfirmContent'),
        okText: t('delete'),
        okType: 'danger',
        cancelText: t('cancel'),
        onOk: () => removeEverywhere(r.email),
      });
      return;
    }
    const instance = modal.confirm({
      title: t('pages.clients.deleteConfirmTitle', { email: r.email }),
      content: t('pages.openvpn.deleteShared', { kind: KIND_LABEL[kind] }),
      okText: t('pages.openvpn.removeHere', { kind: KIND_LABEL[kind] }),
      cancelText: t('cancel'),
      onOk: () => removeHere(r.email),
      footer: (_, { OkBtn, CancelBtn }) => (
        <>
          <CancelBtn />
          <Button
            danger
            onClick={async () => {
              instance.destroy();
              await removeEverywhere(r.email);
            }}
          >
            {t('pages.openvpn.deleteEverywhere')}
          </Button>
          <OkBtn />
        </>
      ),
    });
  }

  const rows = useMemo(() => {
    const allowed = new Set(emails.map((e) => e.toLowerCase()));
    const needle = query.trim().toLowerCase();
    return records.filter((r) => {
      const email = r.email.toLowerCase();
      return allowed.has(email) && (!needle || email.includes(needle));
    });
  }, [records, emails, query]);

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
        <Space size={0}>
          <Tooltip title={t('qrCode')}>
            <Button
              type="text"
              aria-label={`${t('qrCode')} ${r.email}`}
              icon={<QrcodeOutlined aria-hidden />}
              onClick={() => setQrClient(r)}
            />
          </Tooltip>
          <Tooltip title={t('pages.openvpn.changeLogin')}>
            <Button
              type="text"
              aria-label={`${t('pages.openvpn.changeLogin')} ${r.email}`}
              icon={<KeyOutlined aria-hidden />}
              onClick={() => setLoginEmail(r.email)}
            />
          </Tooltip>
          <Tooltip title={t('edit')}>
            <Button
              type="text"
              aria-label={`${t('edit')} ${r.email}`}
              icon={<EditOutlined aria-hidden />}
              onClick={() =>
                navigate(
                  `/clients?search=${encodeURIComponent(r.email)}&edit=${encodeURIComponent(r.email)}`,
                )
              }
            />
          </Tooltip>
          <Tooltip title={t('delete')}>
            <Button
              type="text"
              danger
              aria-label={`${t('delete')} ${r.email}`}
              icon={<DeleteOutlined aria-hidden />}
              onClick={() => void onDelete(r)}
            />
          </Tooltip>
        </Space>
      ),
    },
  ];

  async function save(payload: unknown) {
    const msg = await HttpUtil.post('/panel/api/clients/add', payload, JSON_HEADERS);
    if (msg?.success) await refresh();
    return msg;
  }

  return (
    <Card
      title={t('pages.openvpn.users')}
      extra={
        <Space wrap>
          <Input.Search
            allowClear
            aria-label={t('search')}
            placeholder={t('search')}
            style={{ width: 200 }}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            type="primary"
            icon={<UserAddOutlined aria-hidden />}
            onClick={() => setFormOpen(true)}
          >
            {t('pages.openvpn.addUser')}
          </Button>
        </Space>
      }
    >
      <Table
        rowKey="email"
        size="small"
        loading={isFetching}
        columns={columns}
        dataSource={rows}
        pagination={{
          defaultPageSize: 20,
          pageSizeOptions: [20, 50, 100],
          showSizeChanger: true,
          showTotal: (n) => `${n}`,
          hideOnSinglePage: true,
        }}
        scroll={{ x: 'max-content' }}
      />
      <LazyMount when={formOpen}>
        <ClientFormModal
          open={formOpen}
          mode="add"
          client={null}
          inbounds={inbounds}
          initialTunnel={{ [kind]: true }}
          save={save}
          onOpenChange={setFormOpen}
        />
      </LazyMount>
      {modalContextHolder}
      <LazyMount when={loginEmail !== null}>
        <TunnelLoginModal kind={kind} email={loginEmail} onClose={() => setLoginEmail(null)} />
      </LazyMount>
      <LazyMount when={qrClient !== null}>
        <ClientQrModal
          open={qrClient !== null}
          client={qrClient}
          inboundsById={inboundsById}
          subSettings={subSettings}
          onOpenChange={(open) => !open && setQrClient(null)}
        />
      </LazyMount>
    </Card>
  );
}
