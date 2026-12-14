import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfigProvider, Layout, message } from 'antd';
import {
  Check,
  CircleCheck,
  CirclePause,
  CirclePlay,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';

import { HttpUtil } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { useTheme } from '@/hooks/useTheme';
import { useInboundOptions } from '@/api/queries/useInboundOptions';
import type { ShopConfig, ShopOrder, ShopPlan } from '@/generated/types';
import AppSidebar from '@/layouts/AppSidebar';
import { Badge } from '@/components/shadcn/badge';
import type { BadgeVariant } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { Card, CardContent, CardHeader } from '@/components/shadcn/card';
import { MultiSelect, Select, Switch } from '@/components/shadcn/controls';
import { DataTable, Pager } from '@/components/shadcn/data-table';
import { Field, Input, PasswordInput, Textarea } from '@/components/shadcn/input';
import { Confirm, Dialog } from '@/components/shadcn/overlay';
import '@/pages/settings/SettingsPage.css';

interface SalesAdmin {
  id: number;
  username: string;
  hasSecret: boolean;
}

const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } };
const KINDS = ['v2ray', 'openvpn', 'l2tp', 'all'] as const;
const ORDERS_PER_PAGE = 20;
const STATUS_VARIANT: Record<string, BadgeVariant> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'destructive',
};
const EMPTY_PLAN: ShopPlan = {
  id: 0,
  name: '',
  kind: 'all',
  totalGB: 0,
  days: 30,
  limitIp: 0,
  priceToman: 0,
  priceUsdt: 0,
  inboundIds: [],
  sortOrder: 1,
  enabled: true,
  createdAt: 0,
};
const PAYMENT_FIELDS = [
  { key: 'cardNumber', label: 'pages.shop.cardNumber', dir: 'ltr' },
  { key: 'cardHolder', label: 'pages.shop.cardHolder', dir: undefined },
  { key: 'usdtAddress', label: 'pages.shop.usdtAddress', dir: 'ltr' },
  { key: 'usdtNetwork', label: 'pages.shop.usdtNetwork', dir: 'ltr' },
] as const;
const PLAN_NUMBERS = [
  ['totalGB', 'pages.shop.trafficHint'],
  ['days', 'pages.shop.daysHint'],
  ['limitIp', 'pages.shop.limitIp'],
  ['sortOrder', 'pages.shop.sortOrder'],
  ['priceToman', 'pages.shop.priceToman'],
  ['priceUsdt', 'pages.shop.priceUsdt'],
] as const;

/** Plans and payment details the Telegram bot sells with, and the orders it took. */
export default function ShopPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);

  const { data: inbounds = [] } = useInboundOptions();
  const [config, setConfig] = useState<ShopConfig>({
    enabled: false,
    cardNumber: '',
    cardHolder: '',
    usdtAddress: '',
    usdtNetwork: 'TRC20',
  });
  const [role, setRole] = useState('admin');
  const [salesAdmins, setSalesAdmins] = useState<SalesAdmin[]>([]);
  // Without an id this adds a sales admin; with one it sets that admin's password.
  const [account, setAccount] = useState<{
    id?: number;
    username: string;
    password: string;
  } | null>(null);
  const [secretInfo, setSecretInfo] = useState<{ username: string; secret: string } | null>(null);
  const [plans, setPlans] = useState<ShopPlan[]>([]);
  const [orders, setOrders] = useState<ShopOrder[]>([]);
  const [orderPage, setOrderPage] = useState(1);
  const [editing, setEditing] = useState<ShopPlan | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const me = await HttpUtil.get<{ role: string }>('/panel/api/shop/me', undefined, {
      silent: true,
    });
    const myRole = me?.obj?.role ?? 'admin';
    setRole(myRole);
    if (myRole !== 'sales') {
      const admins = await HttpUtil.get<SalesAdmin[]>('/panel/api/salesAdmins', undefined, {
        silent: true,
      });
      if (admins?.success) setSalesAdmins(admins.obj ?? []);
    }
    const [cfg, planList, orderList] = await Promise.all([
      HttpUtil.get<ShopConfig>('/panel/api/shop/config', undefined, { silent: true }),
      HttpUtil.get<ShopPlan[]>('/panel/api/shop/plans', undefined, { silent: true }),
      HttpUtil.get<ShopOrder[]>('/panel/api/shop/orders', undefined, { silent: true }),
    ]);
    if (cfg?.success && cfg.obj) setConfig(cfg.obj);
    if (planList?.success) setPlans(planList.obj ?? []);
    if (orderList?.success) setOrders(orderList.obj ?? []);
    setLoading(false);
  }, []);

  async function decide(id: number, approve: boolean) {
    const msg = await HttpUtil.post(
      `/panel/api/shop/orders/${id}/decide`,
      { approve },
      JSON_HEADERS,
    );
    if (msg?.success) await load();
  }

  useEffect(() => {
    const id = window.setTimeout(load, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  async function saveConfig() {
    await HttpUtil.post('/panel/api/shop/config', config, JSON_HEADERS);
  }

  async function savePlan(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const msg = await HttpUtil.post('/panel/api/shop/plans/save', editing, JSON_HEADERS);
    if (msg?.success) {
      setEditing(null);
      void load();
    }
  }

  async function saveAccount(event: FormEvent) {
    event.preventDefault();
    if (!account) return;
    const { id, username, password } = account;
    if (id !== undefined) {
      const msg = await HttpUtil.post(
        `/panel/api/salesAdmins/${id}/password`,
        { password },
        JSON_HEADERS,
      );
      if (msg?.success) setAccount(null);
      return;
    }
    const msg = await HttpUtil.post<{ secret: string }>(
      '/panel/api/salesAdmins/add',
      { username, password },
      JSON_HEADERS,
    );
    if (msg?.success && msg.obj) {
      setSecretInfo({ username, secret: msg.obj.secret });
      setAccount(null);
      void load();
    }
  }

  async function resetSalesTwoFactor(admin: SalesAdmin) {
    const msg = await HttpUtil.post<{ secret: string }>(
      `/panel/api/salesAdmins/${admin.id}/reset2fa`,
    );
    if (msg?.success && msg.obj) {
      setSecretInfo({ username: admin.username, secret: msg.obj.secret });
      void load();
    }
  }

  async function deleteSalesAdmin(id: number) {
    const msg = await HttpUtil.post(`/panel/api/salesAdmins/${id}/del`);
    if (msg?.success) void load();
  }

  async function toggleSales(enabled: boolean) {
    const msg = await HttpUtil.post('/panel/api/shop/enabled', { enabled }, JSON_HEADERS);
    if (msg?.success) setConfig((c) => ({ ...c, enabled }));
  }

  async function clearOrders() {
    const msg = await HttpUtil.post('/panel/api/shop/orders/clear');
    if (msg?.success) await load();
  }

  async function deletePlan(id: number) {
    const msg = await HttpUtil.post(`/panel/api/shop/plans/${id}/del`);
    if (msg?.success) void load();
  }

  const kindLabel = (kind: string) => t(`pages.shop.kinds.${kind}`);
  const inboundLabel = (id: number) => {
    const ib = inbounds.find((row) => row.id === id);
    return ib?.remark || ib?.tag || `#${id}`;
  };
  const removeButton = (label: string, onConfirm: () => Promise<void>) => (
    <Confirm title={t('pages.shop.deleteConfirm')} confirmText={t('delete')} onConfirm={onConfirm}>
      {(ask) => (
        <Button variant="ghost-destructive" size="icon-sm" aria-label={label} onClick={ask}>
          <Trash2 aria-hidden />
        </Button>
      )}
    </Confirm>
  );

  const lastOrderPage = Math.max(1, Math.ceil(orders.length / ORDERS_PER_PAGE));
  const currentOrderPage = Math.min(orderPage, lastOrderPage);
  const pageOrders = orders.slice(
    (currentOrderPage - 1) * ORDERS_PER_PAGE,
    currentOrderPage * ORDERS_PER_PAGE,
  );

  const pageClass = ['settings-page', isDark && 'is-dark', isUltra && 'is-ultra']
    .filter(Boolean)
    .join(' ');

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
                  title={
                    <>
                      {t('pages.shop.saleStatus')}
                      <Badge variant={config.enabled ? 'success' : 'destructive'}>
                        {config.enabled ? <CircleCheck aria-hidden /> : <CirclePause aria-hidden />}
                        {config.enabled ? t('pages.shop.saleOn') : t('pages.shop.saleOff')}
                      </Badge>
                    </>
                  }
                  action={
                    <Button
                      variant={config.enabled ? 'outline-destructive' : 'default'}
                      onClick={() => toggleSales(!config.enabled)}
                    >
                      {config.enabled ? <CirclePause aria-hidden /> : <CirclePlay aria-hidden />}
                      {config.enabled ? t('tgbot.shop.closeBtn') : t('tgbot.shop.openBtn')}
                    </Button>
                  }
                />
              </Card>

              <Card>
                <CardHeader
                  title={t('pages.shop.orders')}
                  action={
                    <>
                      {role !== 'sales' && (
                        <Confirm
                          title={t('pages.shop.clearOrdersConfirm')}
                          description={t('pages.shop.clearOrdersHint')}
                          confirmText={t('delete')}
                          onConfirm={clearOrders}
                        >
                          {(ask) => (
                            <Button
                              variant="outline-destructive"
                              disabled={orders.every((o) => o.status === 'pending')}
                              onClick={ask}
                            >
                              <Trash2 aria-hidden />
                              {t('pages.shop.clearOrders')}
                            </Button>
                          )}
                        </Confirm>
                      )}
                      <Button variant="outline" onClick={load}>
                        <RefreshCw aria-hidden />
                        {t('pages.openvpn.refresh')}
                      </Button>
                    </>
                  }
                />
                <DataTable<ShopOrder>
                  rowKey={(o) => o.id}
                  loading={loading}
                  rows={pageOrders}
                  columns={[
                    {
                      key: 'id',
                      title: '#',
                      render: (o) => <span className="tw:tabular-nums">{o.id}</span>,
                    },
                    {
                      key: 'customer',
                      title: t('pages.shop.customer'),
                      render: (o) => <bdi>{`${o.tgName} (${o.tgUserId})`}</bdi>,
                    },
                    { key: 'plan', title: t('pages.shop.name'), render: (o) => o.planName },
                    {
                      key: 'amount',
                      title: t('pages.shop.amount'),
                      render: (o) => <span className="tw:tabular-nums">{o.amount}</span>,
                    },
                    {
                      key: 'status',
                      title: t('pages.shop.status'),
                      render: (o) => (
                        <Badge variant={STATUS_VARIANT[o.status]}>
                          {t(`pages.shop.statuses.${o.status}`)}
                        </Badge>
                      ),
                    },
                    {
                      key: 'client',
                      title: t('pages.shop.client'),
                      render: (o) => <bdi>{o.clientEmail}</bdi>,
                    },
                    {
                      key: 'decide',
                      title: '',
                      render: (o) =>
                        o.status === 'pending' && (
                          <div className="tw:flex tw:gap-2">
                            <Confirm
                              destructive={false}
                              title={t('pages.shop.approveConfirm', { id: o.id })}
                              confirmText={t('pages.shop.approve')}
                              onConfirm={() => decide(o.id, true)}
                            >
                              {(ask) => (
                                <Button size="sm" onClick={ask}>
                                  <Check aria-hidden />
                                  {t('pages.shop.approve')}
                                </Button>
                              )}
                            </Confirm>
                            <Confirm
                              title={t('pages.shop.rejectConfirm', { id: o.id })}
                              confirmText={t('pages.shop.reject')}
                              onConfirm={() => decide(o.id, false)}
                            >
                              {(ask) => (
                                <Button size="sm" variant="outline-destructive" onClick={ask}>
                                  <X aria-hidden />
                                  {t('pages.shop.reject')}
                                </Button>
                              )}
                            </Confirm>
                          </div>
                        ),
                    },
                    {
                      key: 'date',
                      title: t('pages.shop.date'),
                      render: (o) => (
                        <span className="tw:whitespace-nowrap">
                          {new Date(o.createdAt).toLocaleString()}
                        </span>
                      ),
                    },
                  ]}
                />
                <Pager
                  className="tw:p-3"
                  page={currentOrderPage}
                  pageSize={ORDERS_PER_PAGE}
                  total={orders.length}
                  sizes={[ORDERS_PER_PAGE]}
                  onChange={setOrderPage}
                />
              </Card>

              <Card>
                <CardHeader
                  title={t('pages.shop.plans')}
                  action={
                    <Button onClick={() => setEditing({ ...EMPTY_PLAN })}>
                      <Plus aria-hidden />
                      {t('pages.shop.addPlan')}
                    </Button>
                  }
                />
                <DataTable<ShopPlan>
                  rowKey={(plan) => plan.id}
                  loading={loading}
                  rows={plans}
                  columns={[
                    {
                      key: 'name',
                      title: t('pages.shop.name'),
                      render: (plan) => <span className="tw:font-medium">{plan.name}</span>,
                    },
                    {
                      key: 'kind',
                      title: t('pages.shop.kind'),
                      render: (plan) => kindLabel(plan.kind),
                    },
                    {
                      key: 'traffic',
                      title: t('pages.shop.traffic'),
                      render: (plan) => (plan.totalGB ? `${plan.totalGB} GB` : '∞'),
                    },
                    {
                      key: 'days',
                      title: t('pages.shop.days'),
                      render: (plan) => plan.days || '∞',
                    },
                    {
                      key: 'toman',
                      title: t('pages.shop.priceToman'),
                      render: (plan) => plan.priceToman,
                    },
                    {
                      key: 'usdt',
                      title: t('pages.shop.priceUsdt'),
                      render: (plan) => plan.priceUsdt,
                    },
                    {
                      key: 'inbounds',
                      title: t('pages.shop.inbounds'),
                      render: (plan) => (
                        <div className="tw:flex tw:flex-wrap tw:gap-1">
                          {(plan.inboundIds ?? []).map((id) => (
                            <Badge key={id} variant="outline">
                              <bdi>{inboundLabel(id)}</bdi>
                            </Badge>
                          ))}
                        </div>
                      ),
                    },
                    {
                      key: 'enabled',
                      title: t('pages.shop.enabled'),
                      render: (plan) => (
                        <Badge variant={plan.enabled ? 'success' : 'secondary'}>
                          {plan.enabled ? t('enabled') : t('disabled')}
                        </Badge>
                      ),
                    },
                    {
                      key: 'actions',
                      title: '',
                      render: (plan) => (
                        <div className="tw:flex tw:justify-end">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`${t('edit')} ${plan.name}`}
                            onClick={() =>
                              setEditing({ ...plan, inboundIds: plan.inboundIds ?? [] })
                            }
                          >
                            <Pencil aria-hidden />
                          </Button>
                          {removeButton(`${t('delete')} ${plan.name}`, () => deletePlan(plan.id))}
                        </div>
                      ),
                    },
                  ]}
                />
              </Card>

              {role !== 'sales' && (
                <Card>
                  <CardHeader
                    title={t('pages.shop.payment')}
                    description={t('pages.shop.paymentHint')}
                    action={<Button onClick={saveConfig}>{t('pages.settings.save')}</Button>}
                  />
                  <CardContent className="tw:grid tw:gap-4 tw:md:grid-cols-2">
                    {PAYMENT_FIELDS.map(({ key, label, dir }) => (
                      <Field key={key} label={t(label)} htmlFor={`shop-${key}`}>
                        <Input
                          id={`shop-${key}`}
                          dir={dir}
                          value={config[key]}
                          onChange={(e) => setConfig({ ...config, [key]: e.target.value })}
                        />
                      </Field>
                    ))}
                  </CardContent>
                </Card>
              )}

              {role !== 'sales' && (
                <Card>
                  <CardHeader
                    title={t('pages.shop.salesAdmins')}
                    description={t('pages.shop.salesAdminsHint')}
                    action={
                      <Button
                        variant="outline"
                        onClick={() => setAccount({ username: '', password: '' })}
                      >
                        <Plus aria-hidden />
                        {t('pages.shop.addSalesAdmin')}
                      </Button>
                    }
                  />
                  <DataTable<SalesAdmin>
                    rowKey={(admin) => admin.id}
                    rows={salesAdmins}
                    columns={[
                      {
                        key: 'username',
                        title: t('pages.shop.username'),
                        render: (admin) => <bdi>{admin.username}</bdi>,
                      },
                      {
                        key: 'actions',
                        title: '',
                        render: (admin) => (
                          <div className="tw:flex tw:justify-end tw:gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setAccount({
                                  id: admin.id,
                                  username: admin.username,
                                  password: '',
                                })
                              }
                            >
                              <KeyRound aria-hidden />
                              {t('pages.shop.password')}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => resetSalesTwoFactor(admin)}
                            >
                              <ShieldCheck aria-hidden />
                              {t('pages.shop.reset2fa')}
                            </Button>
                            {removeButton(`${t('delete')} ${admin.username}`, () =>
                              deleteSalesAdmin(admin.id),
                            )}
                          </div>
                        ),
                      },
                    ]}
                  />
                </Card>
              )}
            </div>
          </Layout.Content>
        </Layout>
      </Layout>

      <Dialog
        open={editing !== null}
        onOpenChange={() => setEditing(null)}
        title={editing?.id ? t('pages.shop.editPlan') : t('pages.shop.addPlan')}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="plan-form">
              {t('pages.settings.save')}
            </Button>
          </>
        }
      >
        {editing && (
          <form id="plan-form" onSubmit={savePlan} className="tw:flex tw:flex-col tw:gap-4">
            <Field label={t('pages.shop.name')} htmlFor="plan-name">
              <Input
                id="plan-name"
                required
                maxLength={64}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </Field>
            <Field label={t('pages.shop.kind')} htmlFor="plan-kind">
              <Select
                id="plan-kind"
                value={editing.kind}
                options={KINDS.map((k) => ({ value: k, label: kindLabel(k) }))}
                onValueChange={(kind) => setEditing({ ...editing, kind })}
              />
            </Field>
            {(editing.kind === 'v2ray' || editing.kind === 'all') && (
              <Field label={t('pages.shop.inbounds')} htmlFor="plan-inbounds">
                <MultiSelect
                  id="plan-inbounds"
                  value={editing.inboundIds ?? []}
                  options={inbounds.map((ib) => ({ value: ib.id, label: inboundLabel(ib.id) }))}
                  onValueChange={(inboundIds) => setEditing({ ...editing, inboundIds })}
                  placeholder="—"
                  searchLabel={t('search')}
                />
              </Field>
            )}
            <div className="tw:grid tw:grid-cols-2 tw:gap-4">
              {PLAN_NUMBERS.map(([field, label]) => (
                <Field
                  key={field}
                  label={t(label)}
                  htmlFor={`plan-${field}`}
                  className="tw:justify-end"
                >
                  {/* Uncontrolled: writing the parsed number back would eat the dot in "0.5". */}
                  <Input
                    id={`plan-${field}`}
                    type="number"
                    min={0}
                    step={field === 'priceUsdt' ? 'any' : 1}
                    placeholder="0"
                    defaultValue={editing[field] || ''}
                    onChange={(e) =>
                      setEditing({ ...editing, [field]: Math.max(0, Number(e.target.value)) })
                    }
                  />
                </Field>
              ))}
            </div>
            <div className="tw:flex tw:items-center tw:gap-2">
              <Switch
                id="plan-enabled"
                checked={editing.enabled}
                onCheckedChange={(enabled) => setEditing({ ...editing, enabled })}
              />
              <label htmlFor="plan-enabled">{t('pages.shop.enabled')}</label>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog
        open={account !== null}
        onOpenChange={() => setAccount(null)}
        title={account?.id === undefined ? t('pages.shop.addSalesAdmin') : t('pages.shop.password')}
        footer={
          <>
            <Button variant="outline" onClick={() => setAccount(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="sales-form">
              {t('pages.settings.save')}
            </Button>
          </>
        }
      >
        {account && (
          <form id="sales-form" onSubmit={saveAccount} className="tw:flex tw:flex-col tw:gap-4">
            <Field label={t('pages.shop.username')} htmlFor="sales-username">
              <Input
                id="sales-username"
                required
                autoComplete="off"
                readOnly={account.id !== undefined}
                value={account.username}
                onChange={(e) => setAccount({ ...account, username: e.target.value })}
              />
            </Field>
            <Field label={t('pages.shop.password')} htmlFor="sales-password">
              <PasswordInput
                id="sales-password"
                required
                autoComplete="new-password"
                toggleLabel={t('pages.settings.security.show')}
                value={account.password}
                onChange={(e) => setAccount({ ...account, password: e.target.value })}
              />
            </Field>
          </form>
        )}
      </Dialog>

      <Dialog
        open={secretInfo !== null}
        onOpenChange={() => setSecretInfo(null)}
        title={t('pages.shop.twoFactorSecret')}
        footer={<Button onClick={() => setSecretInfo(null)}>{t('close')}</Button>}
      >
        {secretInfo && (
          <div className="tw:flex tw:flex-col tw:gap-3">
            <div>
              <b>{secretInfo.username}</b> · {t('pages.shop.twoFactorHint')}
            </div>
            <Textarea
              aria-label={t('pages.shop.twoFactorSecret')}
              dir="ltr"
              readOnly
              className="tw:font-mono"
              value={secretInfo.secret}
            />
          </div>
        )}
      </Dialog>
    </ConfigProvider>
  );
}
