import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Card,
  Col,
  ConfigProvider,
  Form,
  Input,
  InputNumber,
  Layout,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  message,
} from "antd";
import {
  CheckCircleFilled,
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopFilled,
} from "@ant-design/icons";

import { HttpUtil } from "@/utils";
import { setMessageInstance } from "@/utils/messageBus";
import { useTheme } from "@/hooks/useTheme";
import { useInboundOptions } from "@/api/queries/useInboundOptions";
import type { ShopConfig, ShopOrder, ShopPlan } from "@/generated/types";

interface SalesAdmin {
  id: number;
  username: string;
  hasSecret: boolean;
}
import AppSidebar from "@/layouts/AppSidebar";
import { selectTagRender } from "@/components/form/SelectTag";
import "@/pages/settings/SettingsPage.css";

const JSON_HEADERS = { headers: { "Content-Type": "application/json" } };
const KINDS = ["v2ray", "openvpn", "l2tp", "all"] as const;
const STATUS_COLOR: Record<string, string> = {
  pending: "gold",
  approved: "green",
  rejected: "red",
};
const EMPTY_PLAN: ShopPlan = {
  id: 0,
  name: "",
  kind: "all",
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
    cardNumber: "",
    cardHolder: "",
    usdtAddress: "",
    usdtNetwork: "TRC20",
  });
  const [role, setRole] = useState("admin");
  const [salesAdmins, setSalesAdmins] = useState<SalesAdmin[]>([]);
  const [newAdmin, setNewAdmin] = useState<{
    username: string;
    password: string;
  } | null>(null);
  const [secretInfo, setSecretInfo] = useState<{
    username: string;
    secret: string;
  } | null>(null);
  const [plans, setPlans] = useState<ShopPlan[]>([]);
  const [orders, setOrders] = useState<ShopOrder[]>([]);
  const [editing, setEditing] = useState<ShopPlan | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const me = await HttpUtil.get<{ role: string }>(
      "/panel/api/shop/me",
      undefined,
      { silent: true },
    );
    const myRole = me?.obj?.role ?? "admin";
    setRole(myRole);
    if (myRole !== "sales") {
      const admins = await HttpUtil.get<SalesAdmin[]>(
        "/panel/api/salesAdmins",
        undefined,
        { silent: true },
      );
      if (admins?.success) setSalesAdmins(admins.obj ?? []);
    }
    const [cfg, planList, orderList] = await Promise.all([
      HttpUtil.get<ShopConfig>("/panel/api/shop/config", undefined, {
        silent: true,
      }),
      HttpUtil.get<ShopPlan[]>("/panel/api/shop/plans", undefined, {
        silent: true,
      }),
      HttpUtil.get<ShopOrder[]>("/panel/api/shop/orders", undefined, {
        silent: true,
      }),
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
    await HttpUtil.post("/panel/api/shop/config", config, JSON_HEADERS);
  }

  async function savePlan() {
    if (!editing) return;
    const msg = await HttpUtil.post(
      "/panel/api/shop/plans/save",
      editing,
      JSON_HEADERS,
    );
    if (msg?.success) {
      setEditing(null);
      void load();
    }
  }

  async function addSalesAdmin() {
    if (!newAdmin) return;
    const msg = await HttpUtil.post<{ secret: string }>(
      "/panel/api/salesAdmins/add",
      newAdmin,
      JSON_HEADERS,
    );
    if (msg?.success && msg.obj) {
      setSecretInfo({ username: newAdmin.username, secret: msg.obj.secret });
      setNewAdmin(null);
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

  async function setSalesPassword(admin: SalesAdmin) {
    const password = window.prompt(t("pages.shop.password"));
    if (!password) return;
    await HttpUtil.post(
      `/panel/api/salesAdmins/${admin.id}/password`,
      { password },
      JSON_HEADERS,
    );
  }

  async function deleteSalesAdmin(id: number) {
    const msg = await HttpUtil.post(`/panel/api/salesAdmins/${id}/del`);
    if (msg?.success) void load();
  }

  async function toggleSales(enabled: boolean) {
    const msg = await HttpUtil.post(
      "/panel/api/shop/enabled",
      { enabled },
      JSON_HEADERS,
    );
    if (msg?.success) setConfig((c) => ({ ...c, enabled }));
  }

  async function deletePlan(id: number) {
    const msg = await HttpUtil.post(`/panel/api/shop/plans/${id}/del`);
    if (msg?.success) void load();
  }

  const kindLabel = (kind: string) => t(`pages.shop.kinds.${kind}`);
  const inboundLabel = (id: number) => {
    const ib = inbounds.find((row) => row.id === id);
    return ib ? ib.remark || ib.tag : `#${id}`;
  };

  const pageClass = [
    "settings-page",
    isDark && "is-dark",
    isUltra && "is-ultra",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      <Layout className={pageClass}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Row gutter={[16, 12]}>
              <Col span={24}>
                <Card title={t("pages.shop.saleStatus")}>
                  <Space size="middle" wrap>
                    <Tag
                      color={config.enabled ? "success" : "error"}
                      icon={
                        config.enabled ? (
                          <CheckCircleFilled aria-hidden />
                        ) : (
                          <StopFilled aria-hidden />
                        )
                      }
                      style={{
                        fontSize: 14,
                        padding: "4px 14px",
                        borderRadius: 999,
                        marginInlineEnd: 0,
                      }}
                    >
                      {config.enabled
                        ? t("pages.shop.saleOn")
                        : t("pages.shop.saleOff")}
                    </Tag>
                    <Button
                      type="primary"
                      danger={config.enabled}
                      shape="round"
                      icon={
                        config.enabled ? (
                          <PauseCircleOutlined aria-hidden />
                        ) : (
                          <PlayCircleOutlined aria-hidden />
                        )
                      }
                      style={
                        config.enabled
                          ? undefined
                          : { background: "#52c41a", borderColor: "#52c41a" }
                      }
                      onClick={() => toggleSales(!config.enabled)}
                    >
                      {config.enabled
                        ? t("tgbot.shop.closeBtn")
                        : t("tgbot.shop.openBtn")}
                    </Button>
                  </Space>
                </Card>
              </Col>
              {role !== "sales" && (
                <Col span={24}>
                  <Card
                    title={t("pages.shop.payment")}
                    extra={
                      <Button type="primary" onClick={saveConfig}>
                        {t("pages.settings.save")}
                      </Button>
                    }
                  >
                    <Form layout="vertical">
                      <Row gutter={16}>
                        <Col xs={24} md={9}>
                          <Form.Item
                            label={t("pages.shop.cardNumber")}
                            htmlFor="shop-card"
                          >
                            <Input
                              id="shop-card"
                              dir="ltr"
                              value={config.cardNumber}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  cardNumber: e.target.value,
                                })
                              }
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={9}>
                          <Form.Item
                            label={t("pages.shop.cardHolder")}
                            htmlFor="shop-holder"
                          >
                            <Input
                              id="shop-holder"
                              value={config.cardHolder}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  cardHolder: e.target.value,
                                })
                              }
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={15}>
                          <Form.Item
                            label={t("pages.shop.usdtAddress")}
                            htmlFor="shop-usdt"
                          >
                            <Input
                              id="shop-usdt"
                              dir="ltr"
                              value={config.usdtAddress}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  usdtAddress: e.target.value,
                                })
                              }
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={9}>
                          <Form.Item
                            label={t("pages.shop.usdtNetwork")}
                            htmlFor="shop-network"
                          >
                            <Input
                              id="shop-network"
                              dir="ltr"
                              value={config.usdtNetwork}
                              onChange={(e) =>
                                setConfig({
                                  ...config,
                                  usdtNetwork: e.target.value,
                                })
                              }
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <div style={{ opacity: 0.7 }}>
                        {t("pages.shop.paymentHint")}
                      </div>
                    </Form>
                  </Card>
                </Col>
              )}
              {role !== "sales" && (
                <Col span={24}>
                  <Card
                    title={t("pages.shop.salesAdmins")}
                    extra={
                      <Button
                        icon={<PlusOutlined aria-hidden />}
                        onClick={() =>
                          setNewAdmin({ username: "", password: "" })
                        }
                      >
                        {t("pages.shop.addSalesAdmin")}
                      </Button>
                    }
                  >
                    <div style={{ opacity: 0.7, marginBottom: 8 }}>
                      {t("pages.shop.salesAdminsHint")}
                    </div>
                    <Table
                      size="small"
                      rowKey="id"
                      pagination={false}
                      dataSource={salesAdmins}
                      columns={[
                        {
                          title: t("pages.shop.username"),
                          dataIndex: "username",
                        },
                        {
                          title: "",
                          render: (_: unknown, admin: SalesAdmin) => (
                            <Space>
                              <Button
                                size="small"
                                onClick={() => setSalesPassword(admin)}
                              >
                                {t("pages.shop.password")}
                              </Button>
                              <Button
                                size="small"
                                onClick={() => resetSalesTwoFactor(admin)}
                              >
                                {t("pages.shop.reset2fa")}
                              </Button>
                              <Popconfirm
                                title={t("pages.shop.deleteConfirm")}
                                onConfirm={() => deleteSalesAdmin(admin.id)}
                              >
                                <Button
                                  size="small"
                                  danger
                                  icon={<DeleteOutlined aria-hidden />}
                                />
                              </Popconfirm>
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Card>
                </Col>
              )}
              <Col span={24}>
                <Card
                  title={t("pages.shop.plans")}
                  extra={
                    <Button
                      icon={<PlusOutlined aria-hidden />}
                      onClick={() => setEditing({ ...EMPTY_PLAN })}
                    >
                      {t("pages.shop.addPlan")}
                    </Button>
                  }
                >
                  <Table<ShopPlan>
                    rowKey="id"
                    size="small"
                    loading={loading}
                    dataSource={plans}
                    pagination={false}
                    scroll={{ x: "max-content" }}
                    columns={[
                      { title: t("pages.shop.name"), dataIndex: "name" },
                      {
                        title: t("pages.shop.kind"),
                        dataIndex: "kind",
                        render: kindLabel,
                      },
                      {
                        title: t("pages.shop.traffic"),
                        dataIndex: "totalGB",
                        render: (gb: number) => (gb ? `${gb} GB` : "∞"),
                      },
                      {
                        title: t("pages.shop.days"),
                        dataIndex: "days",
                        render: (d: number) => d || "∞",
                      },
                      {
                        title: t("pages.shop.priceToman"),
                        dataIndex: "priceToman",
                      },
                      {
                        title: t("pages.shop.priceUsdt"),
                        dataIndex: "priceUsdt",
                      },
                      {
                        title: t("pages.shop.inbounds"),
                        dataIndex: "inboundIds",
                        render: (ids: number[] | null) =>
                          (ids ?? []).map((id) => (
                            <Tag key={id}>{inboundLabel(id)}</Tag>
                          )),
                      },
                      {
                        title: t("pages.shop.enabled"),
                        dataIndex: "enabled",
                        render: (on: boolean) => (
                          <Tag color={on ? "green" : "default"}>
                            {on ? "ON" : "OFF"}
                          </Tag>
                        ),
                      },
                      {
                        key: "actions",
                        render: (_: unknown, plan: ShopPlan) => (
                          <Space>
                            <Button
                              size="small"
                              aria-label={t("edit")}
                              icon={<EditOutlined aria-hidden />}
                              onClick={() =>
                                setEditing({
                                  ...plan,
                                  inboundIds: plan.inboundIds ?? [],
                                })
                              }
                            />
                            <Popconfirm
                              title={t("pages.shop.deleteConfirm")}
                              onConfirm={() => deletePlan(plan.id)}
                            >
                              <Button
                                size="small"
                                danger
                                aria-label={t("delete")}
                                icon={<DeleteOutlined aria-hidden />}
                              />
                            </Popconfirm>
                          </Space>
                        ),
                      },
                    ]}
                  />
                </Card>
              </Col>
              <Col span={24}>
                <Card
                  title={t("pages.shop.orders")}
                  extra={
                    <Button
                      icon={<ReloadOutlined aria-hidden />}
                      onClick={load}
                    >
                      {t("pages.openvpn.refresh")}
                    </Button>
                  }
                >
                  <Table<ShopOrder>
                    rowKey="id"
                    size="small"
                    loading={loading}
                    dataSource={orders}
                    pagination={{ pageSize: 20, showSizeChanger: false }}
                    scroll={{ x: "max-content" }}
                    columns={[
                      { title: "#", dataIndex: "id" },
                      {
                        title: t("pages.shop.customer"),
                        dataIndex: "tgName",
                        render: (name: string, o: ShopOrder) =>
                          `${name} (${o.tgUserId})`,
                      },
                      { title: t("pages.shop.name"), dataIndex: "planName" },
                      { title: t("pages.shop.amount"), dataIndex: "amount" },
                      {
                        title: t("pages.shop.status"),
                        dataIndex: "status",
                        render: (s: string) => (
                          <Tag color={STATUS_COLOR[s]}>
                            {t(`pages.shop.statuses.${s}`)}
                          </Tag>
                        ),
                      },
                      {
                        title: t("pages.shop.client"),
                        dataIndex: "clientEmail",
                      },
                      {
                        title: "",
                        key: "decide",
                        render: (_: unknown, o: ShopOrder) =>
                          o.status === "pending" && (
                            <Space>
                              <Popconfirm
                                title={t("pages.shop.approveConfirm", {
                                  id: o.id,
                                })}
                                onConfirm={() => decide(o.id, true)}
                              >
                                <Button
                                  size="small"
                                  type="primary"
                                  shape="round"
                                  icon={<CheckOutlined aria-hidden />}
                                  style={{
                                    background: "#52c41a",
                                    borderColor: "#52c41a",
                                  }}
                                >
                                  {t("pages.shop.approve")}
                                </Button>
                              </Popconfirm>
                              <Popconfirm
                                title={t("pages.shop.rejectConfirm", {
                                  id: o.id,
                                })}
                                onConfirm={() => decide(o.id, false)}
                              >
                                <Button
                                  size="small"
                                  danger
                                  shape="round"
                                  icon={<CloseOutlined aria-hidden />}
                                >
                                  {t("pages.shop.reject")}
                                </Button>
                              </Popconfirm>
                            </Space>
                          ),
                      },
                      {
                        title: t("pages.shop.date"),
                        dataIndex: "createdAt",
                        render: (ms: number) => new Date(ms).toLocaleString(),
                      },
                    ]}
                  />
                </Card>
              </Col>
            </Row>
            <Modal
              open={editing !== null}
              title={
                editing?.id ? t("pages.shop.editPlan") : t("pages.shop.addPlan")
              }
              onCancel={() => setEditing(null)}
              onOk={savePlan}
              destroyOnHidden
            >
              {editing && (
                <Form layout="vertical">
                  <Form.Item
                    label={t("pages.shop.name")}
                    htmlFor="plan-name"
                    required
                  >
                    <Input
                      id="plan-name"
                      maxLength={64}
                      value={editing.name}
                      onChange={(e) =>
                        setEditing({ ...editing, name: e.target.value })
                      }
                    />
                  </Form.Item>
                  <Form.Item label={t("pages.shop.kind")} htmlFor="plan-kind">
                    <Select
                      id="plan-kind"
                      value={editing.kind}
                      options={KINDS.map((k) => ({
                        value: k,
                        label: kindLabel(k),
                      }))}
                      onChange={(kind) => setEditing({ ...editing, kind })}
                    />
                  </Form.Item>
                  {(editing.kind === "v2ray" || editing.kind === "all") && (
                    <Form.Item
                      label={t("pages.shop.inbounds")}
                      htmlFor="plan-inbounds"
                      required
                    >
                      <Select
                        id="plan-inbounds"
                        mode="multiple"
                        tagRender={selectTagRender}
                        value={editing.inboundIds ?? []}
                        options={inbounds.map((ib) => ({
                          value: ib.id,
                          label: ib.remark || ib.tag,
                        }))}
                        onChange={(inboundIds) =>
                          setEditing({ ...editing, inboundIds })
                        }
                      />
                    </Form.Item>
                  )}
                  <Row gutter={12}>
                    {(
                      [
                        ["totalGB", "pages.shop.trafficHint"],
                        ["days", "pages.shop.daysHint"],
                        ["limitIp", "pages.shop.limitIp"],
                        ["sortOrder", "pages.shop.sortOrder"],
                        ["priceToman", "pages.shop.priceToman"],
                        ["priceUsdt", "pages.shop.priceUsdt"],
                      ] as const
                    ).map(([field, label]) => (
                      <Col span={12} key={field}>
                        <Form.Item label={t(label)} htmlFor={`plan-${field}`}>
                          <InputNumber
                            id={`plan-${field}`}
                            min={0}
                            step={field === "priceUsdt" ? 0.1 : 1}
                            style={{ width: "100%" }}
                            value={editing[field]}
                            onChange={(v) =>
                              setEditing({
                                ...editing,
                                [field]: Number(v ?? 0),
                              })
                            }
                          />
                        </Form.Item>
                      </Col>
                    ))}
                  </Row>
                  <Form.Item
                    label={t("pages.shop.enabled")}
                    htmlFor="plan-enabled"
                  >
                    <Switch
                      id="plan-enabled"
                      checked={editing.enabled}
                      onChange={(enabled) =>
                        setEditing({ ...editing, enabled })
                      }
                    />
                  </Form.Item>
                </Form>
              )}
            </Modal>
          </Layout.Content>
        </Layout>
      </Layout>
      <Modal
        open={!!newAdmin}
        title={t("pages.shop.addSalesAdmin")}
        onCancel={() => setNewAdmin(null)}
        onOk={addSalesAdmin}
      >
        {newAdmin && (
          <Form layout="vertical">
            <Form.Item
              label={t("pages.shop.username")}
              htmlFor="sales-username"
            >
              <Input
                id="sales-username"
                value={newAdmin.username}
                onChange={(e) =>
                  setNewAdmin({ ...newAdmin, username: e.target.value })
                }
              />
            </Form.Item>
            <Form.Item
              label={t("pages.shop.password")}
              htmlFor="sales-password"
            >
              <Input.Password
                id="sales-password"
                value={newAdmin.password}
                onChange={(e) =>
                  setNewAdmin({ ...newAdmin, password: e.target.value })
                }
              />
            </Form.Item>
          </Form>
        )}
      </Modal>
      <Modal
        open={!!secretInfo}
        title={t("pages.shop.twoFactorSecret")}
        onCancel={() => setSecretInfo(null)}
        footer={<Button onClick={() => setSecretInfo(null)}>OK</Button>}
      >
        {secretInfo && (
          <>
            <p>
              <b>{secretInfo.username}</b> · {t("pages.shop.twoFactorHint")}
            </p>
            <Input.TextArea
              aria-label={t("pages.shop.twoFactorSecret")}
              dir="ltr"
              readOnly
              autoSize
              value={secretInfo.secret}
            />
          </>
        )}
      </Modal>
    </ConfigProvider>
  );
}
