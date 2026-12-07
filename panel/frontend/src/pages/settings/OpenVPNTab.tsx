import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Input, InputNumber, Select, Switch } from "antd";
import type { AllSetting } from "@/models/setting";
import { useClientOptions } from "@/api/queries/useClientOptions";
import { isOutboundProtocol } from "@/schemas/primitives";
import { HttpUtil } from "@/utils";
import { onNumber } from "@/utils/onNumber";
import { SettingListItem } from "@/components/ui";
import { selectTagRender } from "@/components/form";

interface OpenVPNTabProps {
  allSetting: AllSetting;
  updateSetting: (patch: Partial<AllSetting>) => void;
}

function parseEmails(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

export default function OpenVPNTab({
  allSetting,
  updateSetting,
}: OpenVPNTabProps) {
  const { t } = useTranslation();
  const { data: clientEmails = [] } = useClientOptions();
  const [outboundTags, setOutboundTags] = useState<string[]>([]);
  const [balancerTags, setBalancerTags] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const msg = (await HttpUtil.post("/panel/api/xray/", undefined, {
        silent: true,
      })) as {
        success?: boolean;
        obj?: unknown;
      };
      if (cancelled || !msg?.success || typeof msg.obj !== "string") return;
      try {
        const payload = JSON.parse(msg.obj) as Record<string, unknown>;
        const template = (payload.xraySetting || {}) as Record<string, unknown>;
        const tags = new Set<string>();
        for (const o of Array.isArray(template.outbounds)
          ? template.outbounds
          : []) {
          if (
            !o ||
            typeof o !== "object" ||
            isOutboundProtocol(o as Record<string, unknown>, "blackhole")
          )
            continue;
          const tag = (o as Record<string, unknown>).tag;
          if (typeof tag === "string" && tag) tags.add(tag);
        }
        for (const tag of Array.isArray(payload.subscriptionOutboundTags)
          ? payload.subscriptionOutboundTags
          : []) {
          if (typeof tag === "string" && tag) tags.add(tag);
        }
        const routing = (template.routing || {}) as Record<string, unknown>;
        const balancers: string[] = [];
        for (const b of Array.isArray(routing.balancers)
          ? routing.balancers
          : []) {
          const tag =
            b && typeof b === "object"
              ? (b as Record<string, unknown>).tag
              : undefined;
          if (typeof tag === "string" && tag && !tags.has(tag))
            balancers.push(tag);
        }
        setOutboundTags([...tags]);
        setBalancerTags(balancers);
      } catch {
        setOutboundTags([]);
        setBalancerTags([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const outboundOptions = useMemo<
    (
      | { label: string; value: string }
      | { label: string; options: { label: string; value: string }[] }
    )[]
  >(() => {
    const outOpts = outboundTags.map((tag) => ({ label: tag, value: tag }));
    if (balancerTags.length === 0) return outOpts;
    return [
      { label: t("pages.xray.Outbounds"), options: outOpts },
      {
        label: t("pages.xray.Balancers"),
        options: balancerTags.map((tag) => ({ label: tag, value: tag })),
      },
    ];
  }, [outboundTags, balancerTags, t]);

  const selectedClients = useMemo(
    () => parseEmails(allSetting.openvpnClients),
    [allSetting.openvpnClients],
  );

  return (
    <>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t("pages.settings.openvpnInfo")}
      />

      <SettingListItem
        paddings="small"
        title={t("pages.settings.openvpnEnable")}
        description={t("pages.settings.openvpnEnableDesc")}
      >
        <Switch
          checked={allSetting.openvpnEnable}
          onChange={(v) => updateSetting({ openvpnEnable: v })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t("pages.settings.openvpnPort")}
        description={t("pages.settings.openvpnPortDesc")}
      >
        <InputNumber
          value={allSetting.openvpnPort}
          min={1}
          max={65535}
          style={{ width: "100%" }}
          onChange={onNumber((v) => updateSetting({ openvpnPort: v }))}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t("pages.settings.openvpnProto")}
        description={t("pages.settings.openvpnProtoDesc")}
      >
        <Select
          style={{ width: "100%" }}
          value={allSetting.openvpnProto || "udp"}
          options={[
            { label: "UDP", value: "udp" },
            { label: "TCP", value: "tcp" },
          ]}
          onChange={(v) => updateSetting({ openvpnProto: v })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t("pages.settings.openvpnHost")}
        description={t("pages.settings.openvpnHostDesc")}
      >
        <Input
          value={allSetting.openvpnHost}
          placeholder="vpn.example.com"
          onChange={(e) =>
            updateSetting({ openvpnHost: e.target.value.trim() })
          }
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t("pages.settings.openvpnOutbound")}
        description={t("pages.settings.openvpnOutboundDesc")}
      >
        <Select
          style={{ width: "100%" }}
          allowClear
          showSearch
          value={allSetting.openvpnOutbound || undefined}
          placeholder={t("pages.settings.panelOutboundPh")}
          options={outboundOptions}
          onChange={(v) =>
            updateSetting({ openvpnOutbound: (v as string | undefined) || "" })
          }
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t("pages.settings.openvpnClients")}
        description={t("pages.settings.openvpnClientsDesc")}
      >
        <Select
          mode="multiple"
          tagRender={selectTagRender}
          style={{ width: "100%" }}
          allowClear
          showSearch
          value={selectedClients}
          options={clientEmails.map((email) => ({
            label: email,
            value: email,
          }))}
          onChange={(v: string[]) =>
            updateSetting({ openvpnClients: JSON.stringify(v) })
          }
        />
      </SettingListItem>
    </>
  );
}
