import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Card,
  Col,
  ConfigProvider,
  Input,
  Layout,
  Progress,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
  message,
} from "antd";
import {
  AlertOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  NotificationOutlined,
  PlayCircleOutlined,
  RadarChartOutlined,
} from "@ant-design/icons";
import type { ReactNode } from "react";

import { HttpUtil, PromiseUtil } from "@/utils";
import { setMessageInstance } from "@/utils/messageBus";
import { useTheme } from "@/hooks/useTheme";
import AppSidebar from "@/layouts/AppSidebar";
import "@/pages/settings/SettingsPage.css";

const JSON_HEADERS = { headers: { "Content-Type": "application/json" } };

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

/** One numbered step card: a round badge, an icon, the title, a hint and the action. */
function step(
  n: number,
  icon: ReactNode,
  title: string,
  hint: string,
  action: ReactNode,
) {
  return (
    <Card style={{ height: "100%" }}>
      <Space align="start" size="middle" style={{ width: "100%" }}>
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            background: "var(--ant-color-primary-bg, #e6f4ff)",
            color: "var(--ant-color-primary, #1677ff)",
          }}
        >
          {n}
        </div>
        <div style={{ flex: 1 }}>
          <Typography.Title level={5} style={{ marginTop: 0 }}>
            <Space>
              {icon}
              {title}
            </Space>
          </Typography.Title>
          {hint && (
            <Typography.Paragraph type="secondary">{hint}</Typography.Paragraph>
          )}
          {action}
        </div>
      </Space>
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

  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [countries, setCountries] = useState<string[]>([]);
  const [country, setCountry] = useState("");
  const [auto, setAuto] = useState(false);
  const [result, setResult] = useState<FilterResult | null>(null);
  const [checking, setChecking] = useState(false);

  const loadStatus = useCallback(async () => {
    const msg = await HttpUtil.get<Status>(
      "/panel/api/migration/status",
      undefined,
      { silent: true },
    );
    if (msg?.success && msg.obj) setStatus(msg.obj);
  }, []);

  useEffect(() => {
    const load = async () => {
      const info = await HttpUtil.get<{
        config: { country: string; auto: boolean };
        state: FilterResult;
      }>("/panel/api/migration/filter", undefined, { silent: true });
      if (info?.success && info.obj) {
        setCountry(info.obj.config.country);
        setAuto(info.obj.config.auto);
        if (info.obj.state.checkedAt) setResult(info.obj.state);
      }
      const list = await HttpUtil.get<string[]>(
        "/panel/api/migration/filter/countries",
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

  async function broadcast(path: "announce" | "restore") {
    setBusy(true);
    const msg = await HttpUtil.post(
      `/panel/api/migration/${path}`,
      { note },
      JSON_HEADERS,
    );
    setBusy(false);
    if (msg?.success) void loadStatus();
  }

  function exportDb() {
    window.location.href =
      (window.X_UI_BASE_PATH || "") + "panel/api/server/getDb";
  }

  function importDb() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".dump,.db";
    input.addEventListener("change", async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const form = new FormData();
      form.append("db", file);
      form.append("keepHostSettings", "true");
      setBusy(true);
      const up = await HttpUtil.post("/panel/api/server/importDB", form, {
        headers: { "Content-Type": "multipart/form-data" },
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
    await HttpUtil.post(
      "/panel/api/migration/filter/config",
      next,
      JSON_HEADERS,
    );
  }

  async function checkNow() {
    if (!country) return;
    setChecking(true);
    const msg = await HttpUtil.post<FilterResult>(
      "/panel/api/migration/filter/check",
      { country },
      JSON_HEADERS,
    );
    setChecking(false);
    if (msg?.success && msg.obj) setResult(msg.obj);
  }

  const pageClass = [
    "settings-page",
    isDark && "is-dark",
    isUltra && "is-ultra",
  ]
    .filter(Boolean)
    .join(" ");
  const pct =
    status && status.total > 0
      ? Math.round((status.sent / status.total) * 100)
      : 0;

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      <Layout className={pageClass}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Row gutter={[16, 16]}>
              <Col span={24}>
                <Card>
                  <Typography.Title level={4} style={{ marginTop: 0 }}>
                    {t("pages.migration.title")}
                  </Typography.Title>
                  <Typography.Paragraph
                    type="secondary"
                    style={{ marginBottom: 0 }}
                  >
                    {t("pages.migration.intro")}
                  </Typography.Paragraph>
                  {status?.frozen && (
                    <Tag
                      color="processing"
                      style={{
                        marginTop: 12,
                        borderRadius: 999,
                        padding: "4px 14px",
                      }}
                    >
                      {t("pages.migration.frozen")}
                    </Tag>
                  )}
                  {status && status.total > 0 && (
                    <div style={{ marginTop: 16 }}>
                      <Typography.Text type="secondary">
                        {t("pages.migration.progress")}: {status.sent}/
                        {status.total} ({status.kind})
                      </Typography.Text>
                      <Progress
                        percent={pct}
                        status={status.running ? "active" : "success"}
                      />
                    </div>
                  )}
                </Card>
              </Col>
              <Col xs={24} md={12}>
                {step(
                  1,
                  <NotificationOutlined aria-hidden />,
                  t("pages.migration.s1"),
                  t("pages.migration.announceHint"),
                  <>
                    <Input.TextArea
                      rows={2}
                      maxLength={500}
                      aria-label={t("pages.migration.note")}
                      value={note}
                      placeholder={t("pages.migration.note")}
                      onChange={(e) => setNote(e.target.value)}
                      style={{ marginBottom: 12 }}
                    />
                    <Button
                      danger
                      type="primary"
                      shape="round"
                      icon={<NotificationOutlined aria-hidden />}
                      loading={busy}
                      disabled={status?.running}
                      onClick={() => broadcast("announce")}
                    >
                      {t("pages.migration.announce")}
                    </Button>
                  </>,
                )}
              </Col>
              <Col xs={24} md={12}>
                {step(
                  2,
                  <CloudDownloadOutlined aria-hidden />,
                  t("pages.migration.s2"),
                  "",
                  <Button
                    type="primary"
                    shape="round"
                    icon={<CloudDownloadOutlined aria-hidden />}
                    onClick={exportDb}
                  >
                    {t("pages.migration.export")}
                  </Button>,
                )}
              </Col>
              <Col xs={24} md={12}>
                {step(
                  3,
                  <CloudUploadOutlined aria-hidden />,
                  t("pages.migration.s3"),
                  t("pages.migration.importHint"),
                  <Button
                    shape="round"
                    icon={<CloudUploadOutlined aria-hidden />}
                    loading={busy}
                    onClick={importDb}
                  >
                    {t("pages.migration.importBtn")}
                  </Button>,
                )}
              </Col>
              <Col xs={24} md={12}>
                {step(
                  4,
                  <PlayCircleOutlined aria-hidden />,
                  t("pages.migration.s4"),
                  t("pages.migration.restoreHint"),
                  <Button
                    type="primary"
                    shape="round"
                    icon={<PlayCircleOutlined aria-hidden />}
                    style={{ background: "#52c41a", borderColor: "#52c41a" }}
                    loading={busy}
                    disabled={status?.running}
                    onClick={() => broadcast("restore")}
                  >
                    {t("pages.migration.restore")}
                  </Button>,
                )}
              </Col>
              <Col span={24}>
                <Card
                  title={
                    <Space>
                      <RadarChartOutlined aria-hidden />
                      {t("pages.migration.fTitle")}
                    </Space>
                  }
                >
                  <Typography.Paragraph type="secondary">
                    {t("pages.migration.fHint")}
                  </Typography.Paragraph>
                  <Space wrap size="middle">
                    <Select
                      showSearch
                      aria-label={t("pages.migration.fCountry")}
                      style={{ width: 140 }}
                      placeholder={t("pages.migration.fCountry")}
                      value={country || undefined}
                      options={countries.map((c) => ({
                        value: c,
                        label: c.toUpperCase(),
                      }))}
                      onChange={(c) => saveFilter({ country: c, auto })}
                    />
                    <Switch
                      aria-label={t("pages.migration.fAuto")}
                      checked={auto}
                      disabled={!country}
                      onChange={(a) => saveFilter({ country, auto: a })}
                    />
                    <span>{t("pages.migration.fAuto")}</span>
                    <Button
                      shape="round"
                      icon={<AlertOutlined aria-hidden />}
                      loading={checking}
                      disabled={!country}
                      onClick={checkNow}
                    >
                      {t("pages.migration.fCheck")}
                    </Button>
                  </Space>
                  <div style={{ marginTop: 16 }}>
                    {result ? (
                      <Space wrap>
                        <Tag
                          color={result.blocked ? "error" : "success"}
                          icon={
                            result.blocked ? (
                              <CloseCircleFilled aria-hidden />
                            ) : (
                              <CheckCircleFilled aria-hidden />
                            )
                          }
                          style={{
                            fontSize: 14,
                            padding: "4px 14px",
                            borderRadius: 999,
                          }}
                        >
                          {result.country.toUpperCase()} ·{" "}
                          {result.blocked
                            ? t("pages.migration.fBlocked")
                            : t("pages.migration.fOk")}
                        </Tag>
                        {(result.targets ?? []).map((tg) => (
                          <Tag key={tg.port} style={{ borderRadius: 999 }}>
                            {tg.port}: {tg.up}/{tg.total}
                          </Tag>
                        ))}
                        <Typography.Text type="secondary">
                          {t("pages.migration.fLast")}:{" "}
                          {new Date(result.checkedAt).toLocaleString()}
                        </Typography.Text>
                      </Space>
                    ) : (
                      <Typography.Text type="secondary">
                        {t("pages.migration.fNone")}
                      </Typography.Text>
                    )}
                  </div>
                </Card>
              </Col>
            </Row>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
