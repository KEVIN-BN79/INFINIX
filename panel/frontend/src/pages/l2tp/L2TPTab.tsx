import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Input, InputNumber, Select, Space, Switch } from 'antd';
import { SyncOutlined } from '@ant-design/icons';
import type { AllSetting } from '@/models/setting';
import { useClientOptions } from '@/api/queries/useClientOptions';
import { onNumber } from '@/utils/onNumber';
import { SettingListItem } from '@/components/ui';
import { selectTagRender } from '@/components/form';
import { parseEmails, useOutboundOptions } from '@/pages/openvpn/tunnel';

interface L2TPTabProps {
  allSetting: AllSetting;
  updateSetting: (patch: Partial<AllSetting>) => void;
}

const PSK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function randomPsk(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => PSK_ALPHABET[b % PSK_ALPHABET.length]).join('');
}

export default function L2TPTab({ allSetting, updateSetting }: L2TPTabProps) {
  const { t } = useTranslation();
  const { data: clientEmails = [] } = useClientOptions();
  const outboundOptions = useOutboundOptions();
  const selectedClients = useMemo(
    () => parseEmails(allSetting.l2tpClients),
    [allSetting.l2tpClients],
  );

  return (
    <>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        title={t('pages.settings.l2tpInfo')}
      />

      <SettingListItem
        paddings="small"
        title={t('pages.settings.l2tpEnable')}
        description={t('pages.settings.l2tpEnableDesc')}
      >
        <Switch
          checked={allSetting.l2tpEnable}
          onChange={(v) => updateSetting({ l2tpEnable: v })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.l2tpPsk')}
        description={t('pages.settings.l2tpPskDesc')}
      >
        <Space.Compact style={{ width: '100%' }}>
          <Input
            dir="ltr"
            aria-label={t('pages.settings.l2tpPsk')}
            value={allSetting.l2tpPsk}
            maxLength={64}
            onChange={(e) => updateSetting({ l2tpPsk: e.target.value.trim() })}
          />
          <Button
            icon={<SyncOutlined aria-hidden />}
            aria-label={t('pages.settings.l2tpPskGenerate')}
            title={t('pages.settings.l2tpPskGenerate')}
            onClick={() => updateSetting({ l2tpPsk: randomPsk() })}
          />
        </Space.Compact>
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.l2tpAllowPlain')}
        description={t('pages.settings.l2tpAllowPlainDesc')}
      >
        <Switch
          checked={allSetting.l2tpAllowPlain}
          onChange={(v) => updateSetting({ l2tpAllowPlain: v })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnPort')}
        description={t('pages.settings.l2tpPortDesc')}
      >
        <InputNumber
          value={allSetting.l2tpPort}
          min={1}
          max={65535}
          style={{ width: '100%' }}
          onChange={onNumber((v) => updateSetting({ l2tpPort: v }))}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnHost')}
        description={t('pages.settings.l2tpHostDesc')}
      >
        <Input
          value={allSetting.l2tpHost}
          placeholder="vpn.example.com"
          onChange={(e) => updateSetting({ l2tpHost: e.target.value.trim() })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnOutbound')}
        description={t('pages.settings.l2tpOutboundDesc')}
      >
        <Select
          style={{ width: '100%' }}
          allowClear
          showSearch
          value={allSetting.l2tpOutbound || undefined}
          placeholder={t('pages.settings.panelOutboundPh')}
          options={outboundOptions}
          onChange={(v) => updateSetting({ l2tpOutbound: (v as string | undefined) || '' })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnClients')}
        description={t('pages.settings.l2tpClientsDesc')}
      >
        <Select
          mode="multiple"
          tagRender={selectTagRender}
          style={{ width: '100%' }}
          allowClear
          showSearch
          value={selectedClients}
          options={clientEmails.map((email) => ({ label: email, value: email }))}
          onChange={(v: string[]) => updateSetting({ l2tpClients: JSON.stringify(v) })}
        />
      </SettingListItem>
    </>
  );
}
