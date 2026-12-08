import { useTranslation } from 'react-i18next';
import { Typography } from 'antd';

export interface L2TPLogin {
  server: string;
  port: number;
  psk: string;
  allowPlain: boolean;
  username: string;
  password: string;
}

/** The values a device's built-in L2TP/IPsec client asks for. */
export default function L2TPDetails({ info }: { info: L2TPLogin }) {
  const { t } = useTranslation();
  const rows: [string, string][] = [
    [
      t('subscription.l2tpServer'),
      info.port && info.port !== 1701 ? `${info.server}:${info.port}` : info.server,
    ],
    [t('subscription.l2tpPsk'), info.psk],
    [t('username'), info.username],
    [t('password'), info.password],
  ];
  return (
    <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
      <Typography.Text type="secondary">{t('subscription.l2tpHint')}</Typography.Text>
      {rows.map(([label, value]) => (
        <Typography.Text key={label}>
          {label}:{' '}
          <Typography.Text code copyable dir="ltr">
            {value}
          </Typography.Text>
        </Typography.Text>
      ))}
      {info.allowPlain && (
        <Typography.Text type="secondary">{t('subscription.l2tpPlainAllowed')}</Typography.Text>
      )}
    </div>
  );
}
