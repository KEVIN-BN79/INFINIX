import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Form, Input, Modal, message } from 'antd';

import { HttpUtil } from '@/utils';
import type { TunnelKind } from '@/pages/openvpn/tunnel';

const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;
const PASSWORD_RE = /^[^\s"'\\#]{6,64}$/;

interface TunnelLoginModalProps {
  kind: TunnelKind;
  /** The client whose login is edited; null closes the modal. */
  email: string | null;
  onClose: () => void;
}

interface LoginValues {
  username: string;
  password: string;
}

/** Edits the username and password one client uses for both OpenVPN and L2TP. */
export default function TunnelLoginModal({ kind, email, onClose }: TunnelLoginModalProps) {
  const { t } = useTranslation();
  const [form] = Form.useForm<LoginValues>();
  const [saving, setSaving] = useState(false);
  const [messageApi, contextHolder] = message.useMessage();

  useEffect(() => {
    if (!email) return;
    let cancelled = false;
    (async () => {
      const msg = await HttpUtil.get(
        `/panel/api/setting/${kind}Client?email=${encodeURIComponent(email)}`,
        undefined,
        { silent: true },
      );
      const obj = msg?.success ? (msg.obj as Partial<LoginValues> | null) : null;
      if (!cancelled && obj) {
        form.setFieldsValue({ username: obj.username ?? '', password: obj.password ?? '' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [email, kind, form]);

  async function save() {
    if (!email) return;
    const values = await form.validateFields();
    setSaving(true);
    try {
      const msg = await HttpUtil.post('/panel/api/setting/tunnelLoginSet', {
        email,
        username: values.username,
        password: values.password,
      });
      if (msg?.success) {
        messageApi.success(t('pages.openvpn.loginSaved'));
        onClose();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={email !== null}
      title={`${t('pages.openvpn.changeLogin')} — ${email ?? ''}`}
      okText={t('save')}
      cancelText={t('cancel')}
      confirmLoading={saving}
      onOk={save}
      onCancel={onClose}
      destroyOnHidden
    >
      {contextHolder}
      <Form form={form} layout="vertical" preserve={false}>
        <Form.Item
          name="username"
          label={t('username')}
          extra={t('pages.openvpn.loginShared')}
          rules={[
            { required: true, pattern: USERNAME_RE, message: t('pages.openvpn.usernameRule') },
          ]}
        >
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item
          name="password"
          label={t('password')}
          rules={[
            { required: true, pattern: PASSWORD_RE, message: t('pages.openvpn.passwordRule') },
          ]}
        >
          <Input autoComplete="off" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
