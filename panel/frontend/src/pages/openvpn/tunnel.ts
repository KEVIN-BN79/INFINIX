import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isOutboundProtocol } from '@/schemas/primitives';
import { HttpUtil } from '@/utils';

export type TunnelKind = 'openvpn' | 'l2tp';

export function parseEmails(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

type OutboundOption =
  | { label: string; value: string }
  | { label: string; options: { label: string; value: string }[] };

/** The outbounds and balancers a tunnel server's traffic can be pinned to. */
export function useOutboundOptions(): OutboundOption[] {
  const { t } = useTranslation();
  const [outboundTags, setOutboundTags] = useState<string[]>([]);
  const [balancerTags, setBalancerTags] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const msg = (await HttpUtil.post('/panel/api/xray/', undefined, {
        silent: true,
      })) as {
        success?: boolean;
        obj?: unknown;
      };
      if (cancelled || !msg?.success || typeof msg.obj !== 'string') return;
      try {
        const payload = JSON.parse(msg.obj) as Record<string, unknown>;
        const template = (payload.xraySetting || {}) as Record<string, unknown>;
        const tags = new Set<string>();
        for (const o of Array.isArray(template.outbounds) ? template.outbounds : []) {
          if (
            !o ||
            typeof o !== 'object' ||
            isOutboundProtocol(o as Record<string, unknown>, 'blackhole')
          )
            continue;
          const tag = (o as Record<string, unknown>).tag;
          if (typeof tag === 'string' && tag) tags.add(tag);
        }
        for (const tag of Array.isArray(payload.subscriptionOutboundTags)
          ? payload.subscriptionOutboundTags
          : []) {
          if (typeof tag === 'string' && tag) tags.add(tag);
        }
        const routing = (template.routing || {}) as Record<string, unknown>;
        const balancers: string[] = [];
        for (const b of Array.isArray(routing.balancers) ? routing.balancers : []) {
          const tag = b && typeof b === 'object' ? (b as Record<string, unknown>).tag : undefined;
          if (typeof tag === 'string' && tag && !tags.has(tag)) balancers.push(tag);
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

  return useMemo<OutboundOption[]>(() => {
    const outOpts = outboundTags.map((tag) => ({ label: tag, value: tag }));
    if (balancerTags.length === 0) return outOpts;
    return [
      { label: t('pages.xray.Outbounds'), options: outOpts },
      {
        label: t('pages.xray.Balancers'),
        options: balancerTags.map((tag) => ({ label: tag, value: tag })),
      },
    ];
  }, [outboundTags, balancerTags, t]);
}
