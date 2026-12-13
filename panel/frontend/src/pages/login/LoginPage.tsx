import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfigProvider, message } from 'antd';
import { Check, Languages, LoaderCircle, Monitor, Moon, MoonStar, Sun } from 'lucide-react';

import { useForm } from 'react-hook-form';
import { HttpUtil, LanguageManager } from '@/utils';
import { rhfZodValidate } from '@/components/form/rhf';
import { Button } from '@/components/shadcn/button';
import { Field, Input, PasswordInput } from '@/components/shadcn/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/shadcn/overlay';
import { setMessageInstance } from '@/utils/messageBus';
import { pauseAnimationsUntilLeave, themeModeKey, useTheme } from '@/hooks/useTheme';
import { LoginFormSchema, TwoFactorCodeSchema, type LoginFormValues } from '@/schemas/login';
import infinixLogo from '@/assets/brand/infinix-logo.png';
import BrandAside from '@/components/brand/BrandAside';
import './LoginPage.css';

const HEADLINE_INTERVAL_MS = 2000;

type LoginForm = LoginFormValues;

const basePath = window.X_UI_BASE_PATH || '';

export default function LoginPage() {
  const { t } = useTranslation();
  const { mode, isDark, isUltra, cycleTheme: advanceTheme, antdThemeConfig } = useTheme();
  const [messageApi, messageContextHolder] = message.useMessage();

  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);

  const [fetched, setFetched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [twoFactorEnable, setTwoFactorEnable] = useState(false);
  const [headlineIndex, setHeadlineIndex] = useState(0);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginForm>({
    defaultValues: { username: '', password: '', twoFactorCode: '' },
  });
  const [lang, setLang] = useState<string>(() => LanguageManager.getLanguage());

  const headlineWords = useMemo(() => [t('pages.login.hello'), t('pages.login.title')], [t]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setHeadlineIndex((i) => (i + 1) % headlineWords.length);
    }, HEADLINE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [headlineWords.length]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const msg = await HttpUtil.post('/getTwoFactorEnable');
      if (cancelled) return;
      if (msg.success) setTwoFactorEnable(!!msg.obj);
      setFetched(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onSubmit = useCallback(async (values: LoginForm) => {
    setSubmitting(true);
    try {
      const msg = await HttpUtil.post('/login', values);
      if (msg.success) window.location.href = basePath + 'panel/';
    } finally {
      setSubmitting(false);
    }
  }, []);

  const onLangChange = useCallback((next: string) => {
    setLang(next);
    LanguageManager.setLanguage(next);
  }, []);

  const cycleTheme = useCallback(() => {
    pauseAnimationsUntilLeave('login-theme-cycle');
    advanceTheme();
  }, [advanceTheme]);

  const pageClass = useMemo(() => {
    const classes = ['login-app'];
    if (isDark) classes.push('is-dark');
    if (isUltra) classes.push('is-ultra');
    return classes.join(' ');
  }, [isDark, isUltra]);

  const languages = LanguageManager.supportedLanguages as {
    value: string;
    name: string;
    icon: string;
  }[];
  const ThemeIcon = mode === 'system' ? Monitor : !isDark ? Sun : isUltra ? MoonStar : Moon;
  const themeLabel = `${t('menu.theme')}: ${t(themeModeKey(mode, isUltra))}`;

  const fieldProps = (name: keyof LoginForm) => {
    const error = errors[name]?.message;
    return {
      id: `login-${name}`,
      className: 'tw:h-10',
      'aria-invalid': !!error,
      'aria-describedby': error ? `login-${name}-error` : undefined,
    };
  };
  const errorText = (name: keyof LoginForm) => {
    const error = errors[name]?.message;
    return error && t(error, { defaultValue: error });
  };

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      <div className={pageClass}>
        <main className="login-content">
          <div className="login-toolbar">
            <Button
              id="login-theme-cycle"
              variant="outline"
              size="icon"
              aria-label={themeLabel}
              title={themeLabel}
              onClick={cycleTheme}
            >
              <ThemeIcon aria-hidden />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t('pages.settings.language')}>
                  <Languages aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {languages.map((l) => (
                  <DropdownMenuItem key={l.value} onSelect={() => onLangChange(l.value)}>
                    <span aria-hidden="true">{l.icon}</span>
                    <span>{l.name}</span>
                    {l.value === lang && <Check aria-hidden className="tw:ms-auto" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <BrandAside />

          <div className="login-wrapper">
            {!fetched ? (
              <LoaderCircle
                role="status"
                aria-label={t('loading')}
                className="tw:size-8 tw:animate-spin tw:text-primary-text"
              />
            ) : (
              <div className="login-card">
                <div className="brand">
                  <img src={infinixLogo} alt="" width={40} height={40} className="tw:rounded-xl" />
                  <span className="brand-name">Infinix</span>
                </div>
                <h2 className="welcome">
                  <b key={headlineIndex}>{headlineWords[headlineIndex]}</b>
                </h2>

                <form
                  noValidate
                  className="tw:flex tw:flex-col tw:gap-4"
                  onSubmit={handleSubmit(onSubmit)}
                >
                  <Field
                    label={t('username')}
                    htmlFor="login-username"
                    error={errorText('username')}
                  >
                    <Input
                      {...fieldProps('username')}
                      {...register('username', {
                        validate: rhfZodValidate(LoginFormSchema.shape.username),
                      })}
                      autoComplete="username"
                      autoFocus
                    />
                  </Field>

                  <Field
                    label={t('password')}
                    htmlFor="login-password"
                    error={errorText('password')}
                  >
                    <PasswordInput
                      {...fieldProps('password')}
                      {...register('password', {
                        validate: rhfZodValidate(LoginFormSchema.shape.password),
                      })}
                      autoComplete="current-password"
                      toggleLabel={t('pages.settings.security.show')}
                    />
                  </Field>

                  {twoFactorEnable && (
                    <Field
                      label={t('twoFactorCode')}
                      htmlFor="login-twoFactorCode"
                      error={errorText('twoFactorCode')}
                    >
                      <Input
                        {...fieldProps('twoFactorCode')}
                        {...register('twoFactorCode', {
                          validate: rhfZodValidate(TwoFactorCodeSchema),
                        })}
                        autoComplete="one-time-code"
                        inputMode="numeric"
                        dir="ltr"
                      />
                    </Field>
                  )}

                  <Button type="submit" loading={submitting} className="tw:mt-2 tw:h-10 tw:w-full">
                    {t('login')}
                  </Button>
                </form>
              </div>
            )}
          </div>
        </main>
      </div>
    </ConfigProvider>
  );
}
