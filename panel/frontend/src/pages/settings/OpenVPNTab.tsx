import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Input, InputNumber, Select, Switch } from 'antd';
import type { AllSetting } from '@/models/setting';
import { useClientOptions } from '@/api/queries/useClientOptions';
import { onNumber } from '@/utils/onNumber';
import { SettingListItem } from '@/components/ui';
import { selectTagRender } from '@/components/form';
import { parseEmails, useOutboundOptions } from '@/pages/openvpn/tunnel';

interface OpenVPNTabProps {
  allSetting: AllSetting;
  updateSetting: (patch: Partial<AllSetting>) => void;
}

export default function OpenVPNTab({ allSetting, updateSetting }: OpenVPNTabProps) {
  const { t } = useTranslation();
  const { data: clientEmails = [] } = useClientOptions();
  const outboundOptions = useOutboundOptions();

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
        message={t('pages.settings.openvpnInfo')}
      />

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnEnable')}
        description={t('pages.settings.openvpnEnableDesc')}
      >
        <Switch
          checked={allSetting.openvpnEnable}
          onChange={(v) => updateSetting({ openvpnEnable: v })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnPort')}
        description={t('pages.settings.openvpnPortDesc')}
      >
        <InputNumber
          value={allSetting.openvpnPort}
          min={1}
          max={65535}
          style={{ width: '100%' }}
          onChange={onNumber((v) => updateSetting({ openvpnPort: v }))}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnProto')}
        description={t('pages.settings.openvpnProtoDesc')}
      >
        <Select
          style={{ width: '100%' }}
          value={allSetting.openvpnProto || 'udp'}
          options={[
            { label: 'UDP', value: 'udp' },
            { label: 'TCP', value: 'tcp' },
          ]}
          onChange={(v) => updateSetting({ openvpnProto: v })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnHost')}
        description={t('pages.settings.openvpnHostDesc')}
      >
        <Input
          value={allSetting.openvpnHost}
          placeholder="vpn.example.com"
          onChange={(e) => updateSetting({ openvpnHost: e.target.value.trim() })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnOutbound')}
        description={t('pages.settings.openvpnOutboundDesc')}
      >
        <Select
          style={{ width: '100%' }}
          allowClear
          showSearch
          value={allSetting.openvpnOutbound || undefined}
          placeholder={t('pages.settings.panelOutboundPh')}
          options={outboundOptions}
          onChange={(v) => updateSetting({ openvpnOutbound: (v as string | undefined) || '' })}
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.openvpnClients')}
        description={t('pages.settings.openvpnClientsDesc')}
      >
        <Select
          mode="multiple"
          tagRender={selectTagRender}
          style={{ width: '100%' }}
          allowClear
          showSearch
          value={selectedClients}
          options={clientEmails.map((email) => ({
            label: email,
            value: email,
          }))}
          onChange={(v: string[]) => updateSetting({ openvpnClients: JSON.stringify(v) })}
        />
      </SettingListItem>
    </>
  );
}
