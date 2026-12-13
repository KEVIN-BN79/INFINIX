import { lazy, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { KeyRound, Pencil, QrCode, Trash2, UserPlus } from 'lucide-react';

import { Badge } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { Card, CardHeader } from '@/components/shadcn/card';
import { DataTable, Pager } from '@/components/shadcn/data-table';
import type { Column } from '@/components/shadcn/data-table';
import { SearchInput } from '@/components/shadcn/input';
import { ConfirmDialog, Tooltip } from '@/components/shadcn/overlay';
import { HttpUtil, IntlUtil } from '@/utils';
import { keys } from '@/api/queryKeys';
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
const KIND_LABEL: Record<TunnelKind, string> = {
  openvpn: 'OpenVPN',
  l2tp: 'L2TP',
};
const NO_INBOUND_OPTIONS: InboundOption[] = [];
const JSON_HEADERS = {
  headers: { 'Content-Type': 'application/json' },
} as const;

interface TunnelUsersProps {
  kind: TunnelKind;
  /** Emails in the other tunnel server's list, to tell a shared client apart. */
  otherEmails: string[];
}

/** The clients of one tunnel server, and "add user" for an OpenVPN/L2TP-only client. */
export default function TunnelUsers({ kind, otherEmails }: TunnelUsersProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { datepicker } = useDatepicker();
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
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  // The server pages the list, so thousands of users never load at once.
  const { data: pageData, isFetching } = useQuery({
    queryKey: [...keys.clients.all(), 'tunnel', kind, page, pageSize, query],
    queryFn: async () => {
      const qs = new URLSearchParams({
        kind,
        page: String(page),
        pageSize: String(pageSize),
        search: query,
      });
      const msg = await HttpUtil.get(`/panel/api/clients/tunnel?${qs}`, undefined, {
        silent: true,
      });
      if (!msg?.success) throw new Error(msg?.msg || 'Failed to load users');
      return (msg.obj ?? { items: [], total: 0 }) as {
        items: ClientRecord[];
        total: number;
      };
    },
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
  const rows = pageData?.items ?? [];
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<{ email: string; shared: boolean } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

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
    setDeleting({ email: r.email, shared });
    setDeleteOpen(true);
  }

  const columns: Column<ClientRecord>[] = [
    {
      key: 'email',
      title: t('pages.clients.email'),
      render: (r) => <bdi className="tw:font-medium">{r.email}</bdi>,
    },
    {
      title: t('pages.clients.traffic'),
      key: 'traffic',
      width: 260,
      render: (r) => (
        <ClientTrafficCell
          up={r.traffic?.up}
          down={r.traffic?.down}
          total={r.totalGB}
          enabled={r.enable}
        />
      ),
    },
    {
      title: t('pages.clients.expiryTime'),
      key: 'expiryTime',
      render: (r) =>
        (r.expiryTime ?? 0) > 0 ? IntlUtil.formatDate(r.expiryTime ?? 0, datepicker) : '∞',
    },
    {
      title: t('status'),
      key: 'enable',
      render: (r) => (
        <Badge variant={r.enable ? 'success' : 'destructive'}>
          {r.enable ? t('enabled') : t('disabled')}
        </Badge>
      ),
    },
    {
      title: t('subscription.title'),
      key: 'sub',
      render: (r) => {
        const actions = [
          { label: t('qrCode'), icon: QrCode, run: () => setQrClient(r) },
          {
            label: t('pages.openvpn.changeLogin'),
            icon: KeyRound,
            run: () => setLoginEmail(r.email),
          },
          {
            label: t('edit'),
            icon: Pencil,
            run: () =>
              navigate(
                `/clients?search=${encodeURIComponent(r.email)}&edit=${encodeURIComponent(r.email)}`,
              ),
          },
          { label: t('delete'), icon: Trash2, run: () => void onDelete(r), destructive: true },
        ];
        return (
          <div className="tw:flex">
            {actions.map(({ label, icon: Icon, run, destructive }) => (
              <Tooltip key={label} content={label}>
                <Button
                  variant={destructive ? 'ghost-destructive' : 'ghost'}
                  size="icon-sm"
                  aria-label={`${label} ${r.email}`}
                  onClick={run}
                >
                  <Icon aria-hidden />
                </Button>
              </Tooltip>
            ))}
          </div>
        );
      },
    },
  ];

  async function save(payload: unknown) {
    const msg = await HttpUtil.post('/panel/api/clients/add', payload, JSON_HEADERS);
    if (msg?.success) await refresh();
    return msg;
  }

  return (
    <Card>
      <CardHeader
        title={t('pages.openvpn.users')}
        action={
          <>
            <SearchInput
              className="tw:w-52"
              aria-label={t('search')}
              placeholder={t('search')}
              clearLabel={t('clear')}
              value={query}
              onValueChange={(value) => {
                setQuery(value);
                setPage(1);
              }}
            />
            <Button onClick={() => setFormOpen(true)}>
              <UserPlus aria-hidden />
              {t('pages.openvpn.addUser')}
            </Button>
          </>
        }
      />
      <DataTable rowKey={(r) => r.email} loading={isFetching} columns={columns} rows={rows} />
      <Pager
        className="tw:p-3"
        page={page}
        pageSize={pageSize}
        total={pageData?.total ?? 0}
        sizes={[20, 50, 100]}
        onChange={(p, size) => {
          setPage(p);
          setPageSize(size);
        }}
      />
      {deleting && (
        <ConfirmDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          title={t('pages.clients.deleteConfirmTitle', { email: deleting.email })}
          description={
            deleting.shared
              ? t('pages.openvpn.deleteShared', { kind: KIND_LABEL[kind] })
              : t('pages.clients.deleteConfirmContent')
          }
          confirmText={
            deleting.shared
              ? t('pages.openvpn.removeHere', { kind: KIND_LABEL[kind] })
              : t('delete')
          }
          destructive={!deleting.shared}
          onConfirm={() =>
            deleting.shared ? removeHere(deleting.email) : removeEverywhere(deleting.email)
          }
          extraAction={
            deleting.shared && (
              <Button
                variant="outline-destructive"
                onClick={() => {
                  setDeleteOpen(false);
                  void removeEverywhere(deleting.email);
                }}
              >
                {t('pages.openvpn.deleteEverywhere')}
              </Button>
            )
          }
        />
      )}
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
