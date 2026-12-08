import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input, Space, Typography } from 'antd';
import { DownloadOutlined, SaveOutlined } from '@ant-design/icons';
import { HttpUtil } from '@/utils';
import { SettingListItem } from '@/components/ui';
import type { TgBotProfile } from '@/generated/types';

const EMPTY: TgBotProfile = { name: '', description: '', shortDescription: '' };

// Telegram's own limits; the server enforces them too.
const LIMITS = { name: 64, description: 512, shortDescription: 120 } as const;

export default function TelegramProfile() {
  const { t } = useTranslation();
  const [profile, setProfile] = useState<TgBotProfile>(EMPTY);
  const [photo, setPhoto] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // Saving before a load would blank the live name and descriptions.
  const [loaded, setLoaded] = useState(false);

  function fetchProfile(silent: boolean) {
    return HttpUtil.get<TgBotProfile>('/panel/api/setting/tgBotProfile', undefined, { silent });
  }

  function apply(res: Awaited<ReturnType<typeof fetchProfile>>) {
    if (res.success && res.obj) {
      setProfile(res.obj);
      setLoaded(true);
    }
  }

  async function reload() {
    setLoading(true);
    try {
      apply(await fetchProfile(false));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let alive = true;
    void fetchProfile(true)
      .then((res) => alive && apply(res))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  async function save() {
    const form = new FormData();
    form.append('name', profile.name);
    form.append('description', profile.description);
    form.append('shortDescription', profile.shortDescription);
    if (photo) form.append('photo', photo);
    setSaving(true);
    try {
      const res = await HttpUtil.post('/panel/api/setting/tgBotProfile', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (res.success) setPhoto(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Typography.Paragraph type="secondary">
        {t('pages.settings.tgProfileDesc')}
      </Typography.Paragraph>
      <SettingListItem paddings="small" title={t('pages.settings.tgProfileName')}>
        <Input
          aria-label={t('pages.settings.tgProfileName')}
          value={profile.name}
          maxLength={LIMITS.name}
          onChange={(e) => setProfile({ ...profile, name: e.target.value })}
        />
      </SettingListItem>
      <SettingListItem
        paddings="small"
        title={t('pages.settings.tgProfileShortDescription')}
        description={t('pages.settings.tgProfileShortDescriptionDesc')}
      >
        <Input.TextArea
          aria-label={t('pages.settings.tgProfileShortDescription')}
          value={profile.shortDescription}
          maxLength={LIMITS.shortDescription}
          showCount
          autoSize={{ minRows: 2 }}
          onChange={(e) => setProfile({ ...profile, shortDescription: e.target.value })}
        />
      </SettingListItem>
      <SettingListItem
        paddings="small"
        title={t('pages.settings.tgProfileDescription')}
        description={t('pages.settings.tgProfileDescriptionDesc')}
      >
        <Input.TextArea
          aria-label={t('pages.settings.tgProfileDescription')}
          value={profile.description}
          maxLength={LIMITS.description}
          showCount
          autoSize={{ minRows: 3 }}
          onChange={(e) => setProfile({ ...profile, description: e.target.value })}
        />
      </SettingListItem>
      <SettingListItem
        paddings="small"
        title={t('pages.settings.tgProfilePhoto')}
        description={t('pages.settings.tgProfilePhotoDesc')}
      >
        <input
          type="file"
          accept="image/jpeg"
          aria-label={t('pages.settings.tgProfilePhoto')}
          onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
        />
      </SettingListItem>
      <Space style={{ marginTop: 16 }}>
        <Button
          icon={<DownloadOutlined aria-hidden />}
          loading={loading}
          onClick={() => void reload()}
        >
          {t('pages.settings.tgProfileLoad')}
        </Button>
        <Button
          type="primary"
          icon={<SaveOutlined aria-hidden />}
          loading={saving}
          disabled={!loaded}
          onClick={() => void save()}
        >
          {t('pages.settings.tgProfileSave')}
        </Button>
      </Space>
    </>
  );
}
