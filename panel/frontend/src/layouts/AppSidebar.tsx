import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, CSSProperties, FocusEvent, ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  AtSign,
  Cable,
  ChevronDown,
  Cloud,
  Code,
  Database,
  Globe,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  MessagesSquare,
  Monitor,
  Moon,
  MoonStar,
  Pin,
  PinOff,
  Scale,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';

import { HttpUtil } from '@/utils';
import { formatPanelVersion } from '@/lib/panel-version';
import { pauseAnimationsUntilLeave, themeModeKey, useTheme } from '@/hooks/useTheme';
import { useAllSettings } from '@/api/queries/useAllSettings';
import { Button } from '@/components/shadcn/button';
import { cn } from '@/components/shadcn/cn';
import { Sheet, Tooltip } from '@/components/shadcn/overlay';
import { useCommandPalette } from '@/components/command-palette/useCommandPalette';
import infinixLogo from '@/assets/brand/infinix-logo.png';
import { PANEL_ROUTES } from '@/routes/panelRoutes';
import './AppSidebar.css';

// The palette listens for Ctrl as well as Cmd, so the chip must not show a
// Mac glyph to the Linux and Windows operators who are most of this panel's.
const SHORTCUT_MODIFIER = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) ? '⌘' : 'Ctrl';
const REPO_URL = 'https://github.com/KEVIN-BN79/INFINIX';
const RAIL_WIDTH = 72;
const SIDER_WIDTH = 220;
const SIDEBAR_PINNED_KEY = 'sidebar-pinned';

let hoveredAcrossRemounts = false;

interface NavItem {
  key: string;
  icon: ComponentType<{ 'aria-hidden'?: boolean }>;
  label: ReactNode;
  children?: NavItem[];
}

const ROW =
  'tw:flex tw:h-9 tw:w-full tw:cursor-pointer tw:items-center tw:gap-3 tw:rounded-md tw:px-3 tw:text-sm tw:font-medium tw:whitespace-nowrap tw:transition-colors tw:outline-none tw:focus-visible:ring-2 tw:focus-visible:ring-ring tw:[&>svg]:size-[18px]';
// `!` because Ant Design injects unlayered link colors for every <a>.
const ROW_IDLE = 'tw:text-muted-foreground! tw:hover:bg-accent! tw:hover:text-foreground!';
const ROW_ACTIVE = 'tw:bg-primary/10! tw:text-primary-text!';

function NavRow({
  item,
  active,
  collapsed,
  nested = false,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  nested?: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      data-slot="nav-link"
      to={item.key}
      aria-current={active ? 'page' : undefined}
      onClick={onNavigate}
      className={cn(
        ROW,
        nested && 'tw:h-8 tw:text-[13px] tw:[&>svg]:size-4',
        active ? ROW_ACTIVE : ROW_IDLE,
      )}
    >
      <Icon aria-hidden />
      <span className={collapsed ? 'tw:sr-only' : 'tw:truncate'}>{item.label}</span>
    </Link>
  );
}

function NavList({
  items,
  selectedKey,
  openKeys,
  collapsed = false,
  onToggle,
  onNavigate,
}: {
  items: NavItem[];
  selectedKey: string;
  openKeys: string[];
  collapsed?: boolean;
  onToggle: (key: string) => void;
  onNavigate?: () => void;
}) {
  return (
    <nav
      data-slot="sidebar-nav"
      className="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col tw:gap-0.5 tw:overflow-x-hidden tw:overflow-y-auto tw:px-3 tw:py-2"
    >
      {items.map((item) => {
        if (!item.children) {
          return (
            <NavRow
              key={item.key}
              item={item}
              active={item.key === selectedKey}
              collapsed={collapsed}
              onNavigate={onNavigate}
            />
          );
        }
        const Icon = item.icon;
        const inside = item.children.some((child) => child.key === selectedKey);
        const open = !collapsed && openKeys.includes(item.key);
        return (
          <div key={item.key} data-slot="nav-group">
            <button
              data-slot="nav-group-trigger"
              type="button"
              aria-expanded={open}
              onClick={() => onToggle(item.key)}
              className={cn(
                ROW,
                inside && !open ? ROW_ACTIVE : ROW_IDLE,
                inside && open && 'tw:text-foreground',
              )}
            >
              <Icon aria-hidden />
              <span className={collapsed ? 'tw:sr-only' : 'tw:truncate'}>{item.label}</span>
              {!collapsed && (
                <ChevronDown
                  aria-hidden
                  className={cn(
                    'tw:ms-auto tw:size-4! tw:transition-transform',
                    open && 'tw:rotate-180',
                  )}
                />
              )}
            </button>
            {open && (
              <div
                data-slot="nav-group-items"
                className="tw:ms-5 tw:my-0.5 tw:flex tw:flex-col tw:gap-0.5 tw:border-s tw:border-border tw:ps-2"
              >
                {item.children.map((child) => (
                  <NavRow
                    key={child.key}
                    item={child}
                    active={child.key === selectedKey}
                    collapsed={false}
                    nested
                    onNavigate={onNavigate}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function ThemeCycleButton({ id }: { id: string }) {
  const { t } = useTranslation();
  const { mode, isDark, isUltra, cycleTheme } = useTheme();
  const Icon = mode === 'system' ? Monitor : !isDark ? Sun : isUltra ? MoonStar : Moon;
  const label = `${t('menu.theme')}: ${t(themeModeKey(mode, isUltra))}`;
  return (
    <Button
      id={id}
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={() => {
        pauseAnimationsUntilLeave(id);
        cycleTheme();
      }}
    >
      <Icon aria-hidden />
    </Button>
  );
}

function Brand() {
  return (
    <span data-slot="brand" className="tw:flex tw:min-w-0 tw:items-center tw:gap-2.5">
      <img src={infinixLogo} alt="" width={28} height={28} className="tw:shrink-0 tw:rounded-md" />
      <span className="tw:text-base tw:font-semibold tw:text-foreground">Infinix</span>
    </span>
  );
}

function CommandTrigger({ collapsed, onOpen }: { collapsed: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const label = t('commandPalette.title');
  return (
    <div data-slot="command" className="tw:px-3 tw:pt-3 tw:pb-1">
      <Tooltip content={collapsed ? label : undefined}>
        <button
          data-slot="command-trigger"
          type="button"
          aria-label={label}
          onClick={onOpen}
          className="tw:flex tw:h-9 tw:w-full tw:cursor-pointer tw:items-center tw:gap-3 tw:rounded-md tw:border tw:border-border tw:bg-muted/60 tw:px-3 tw:text-sm tw:text-muted-foreground tw:transition-colors tw:outline-none tw:hover:text-foreground tw:focus-visible:ring-2 tw:focus-visible:ring-ring"
        >
          <Search aria-hidden className="tw:size-4" />
          {!collapsed && (
            <>
              <span className="tw:truncate">{t('commandPalette.search')}</span>
              <kbd
                dir="ltr"
                className="sidebar-command-kbd tw:ms-auto tw:flex tw:gap-1 tw:rounded-sm tw:border tw:border-solid tw:border-border tw:bg-card tw:px-1.5 tw:font-mono tw:text-[11px] tw:leading-5 tw:text-muted-foreground"
              >
                <span>{SHORTCUT_MODIFIER}</span>
                <span>K</span>
              </kbd>
            </>
          )}
        </button>
      </Tooltip>
    </div>
  );
}

function SidebarFooter({ version, collapsed = false }: { version: string; collapsed?: boolean }) {
  const { t } = useTranslation();
  const label = version ? formatPanelVersion(version) : '';
  async function logout() {
    await HttpUtil.post('/logout');
    window.location.href = window.X_UI_BASE_PATH || '/';
  }
  return (
    <div
      data-slot="sidebar-footer"
      className="tw:flex tw:flex-col tw:gap-0.5 tw:border-t tw:border-border tw:p-3"
    >
      <button
        data-slot="logout"
        type="button"
        onClick={logout}
        className={cn(ROW, ROW_IDLE, 'tw:hover:text-destructive')}
      >
        <LogOut aria-hidden className="tw:rtl:rotate-180" />
        <span className={collapsed ? 'tw:sr-only' : 'tw:truncate'}>{t('logout')}</span>
      </button>
      {label && (
        <a
          data-slot="version"
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Infinix ${label}`}
          title={label}
          className={cn(ROW, ROW_IDLE, 'tw:font-mono tw:text-xs')}
        >
          <Globe aria-hidden />
          {!collapsed && <bdi>{label}</bdi>}
        </a>
      )}
    </div>
  );
}

function readSidebarPinned() {
  try {
    return localStorage.getItem(SIDEBAR_PINNED_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveSidebarPinned(pinned: boolean) {
  try {
    localStorage.setItem(SIDEBAR_PINNED_KEY, String(pinned));
  } catch {}
}

export default function AppSidebar() {
  const { t } = useTranslation();
  const { open: openCommandPalette } = useCommandPalette();
  const { pathname, hash } = useLocation();
  const { allSetting } = useAllSettings();
  const showSubFormats = !!(allSetting.subJsonEnable || allSetting.subClashEnable);
  const showSubBalancers = !!allSetting.subJsonEnable;

  const [hovered, setHovered] = useState(() => hoveredAcrossRemounts);
  const [pinned, setPinned] = useState(readSidebarPinned);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const railCollapsed = !hovered && !pinned;
  const railStyle = useMemo(
    () => ({ '--sider-rail': `${pinned ? SIDER_WIDTH : RAIL_WIDTH}px` }) as CSSProperties,
    [pinned],
  );
  const rootRef = useRef<HTMLDivElement>(null);

  const updateHovered = useCallback((value: boolean) => {
    hoveredAcrossRemounts = value;
    setHovered(value);
  }, []);

  const togglePinned = useCallback(() => {
    const next = !pinned;
    saveSidebarPinned(next);
    setPinned(next);
  }, [pinned]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const el = rootRef.current;
      if (el) updateHovered(el.matches(':hover'));
    }, 150);
    return () => window.clearTimeout(timer);
  }, [updateHovered]);

  const panelVersion = window.X_UI_CUR_VER || '';

  // A sales admin sees only the shop; the server refuses everything else anyway.
  const { data: role } = useQuery({
    queryKey: ['panel', 'role'],
    queryFn: async () => {
      const msg = await HttpUtil.get<{ role: string }>('/panel/api/shop/me', undefined, {
        silent: true,
      });
      return msg?.obj?.role ?? 'admin';
    },
    staleTime: Infinity,
  });
  const settingsChildren = useMemo<NavItem[]>(() => {
    const children: NavItem[] = [
      {
        key: '/settings#general',
        icon: SlidersHorizontal,
        label: t('pages.settings.panelSettings'),
      },
      {
        key: '/settings#security',
        icon: ShieldCheck,
        label: t('pages.settings.securitySettings'),
      },
      {
        key: '/settings#telegram',
        icon: Send,
        label: t('pages.settings.TGBotSettings'),
      },
      {
        key: '/settings#email',
        icon: Mail,
        label: t('pages.settings.emailSettings'),
      },
      {
        key: '/settings#discord',
        icon: MessagesSquare,
        label: t('pages.settings.discordSettings'),
      },
      {
        key: '/settings#wechat',
        icon: MessageCircle,
        label: t('pages.settings.wechatSettings'),
      },
      {
        key: '/settings#subscription',
        icon: Cloud,
        label: t('pages.settings.subSettings'),
      },
    ];
    if (showSubFormats) {
      children.push({
        key: '/settings#subscription-formats',
        icon: Code,
        label: t('menu.subFormats'),
      });
    }
    if (showSubBalancers) {
      children.push({
        key: '/settings#subscription-balancers',
        icon: Scale,
        label: t('pages.settings.subBalancers.menu'),
      });
    }
    return children;
  }, [t, showSubFormats, showSubBalancers]);

  const xrayChildren = useMemo<NavItem[]>(
    () => [
      {
        key: '/xray#basic',
        icon: SlidersHorizontal,
        label: t('pages.xray.basicTemplate'),
      },
      {
        key: '/xray#balancer',
        icon: Scale,
        label: t('pages.xray.Balancers'),
      },
      { key: '/xray#dns', icon: Database, label: 'DNS' },
      {
        key: '/xray#advanced',
        icon: Code,
        label: t('pages.xray.advancedTemplate'),
      },
    ],
    [t],
  );

  const settingsActive = pathname === '/settings';
  const xrayActive = pathname === '/xray';
  const inboundsActive = pathname === '/inbounds';
  const selectedKey = settingsActive
    ? `/settings${hash || '#general'}`
    : inboundsActive
      ? `/inbounds${hash === '#openvpn' || hash === '#l2tp' ? hash : '#list'}`
      : xrayActive
        ? `/xray${hash || '#basic'}`
        : pathname === ''
          ? '/'
          : pathname;

  const openSubmenu = settingsActive
    ? '/settings'
    : xrayActive
      ? '/xray'
      : inboundsActive
        ? '/inbounds'
        : null;
  const [openKeys, setOpenKeys] = useState<string[]>(() => (openSubmenu ? [openSubmenu] : []));
  if (openSubmenu && !openKeys.includes(openSubmenu)) {
    setOpenKeys([...openKeys, openSubmenu]);
  }

  const navItems = useMemo<NavItem[]>(() => {
    const children: Record<string, NavItem[]> = {
      '/settings': settingsChildren,
      '/xray': xrayChildren,
      '/inbounds': [
        { key: '/inbounds#list', icon: Cable, label: t('menu.inbounds') },
        { key: '/inbounds#openvpn', icon: ShieldCheck, label: 'OpenVPN' },
        { key: '/inbounds#l2tp', icon: AtSign, label: 'L2TP' },
      ],
    };
    return PANEL_ROUTES.filter((route) => role !== 'sales' || route.path === '/shop').map(
      (route) => ({
        key: route.path,
        icon: route.icon,
        label: t(route.titleKey),
        children: children[route.path],
      }),
    );
  }, [t, role, settingsChildren, xrayChildren]);

  const toggleGroup = useCallback((key: string) => {
    setOpenKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }, []);

  // Tabbing into the rail opens it, so submenus stay reachable without a mouse.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) updateHovered(false);
  };

  return (
    <div
      ref={rootRef}
      data-slot="sidebar"
      data-state={railCollapsed ? 'collapsed' : 'expanded'}
      className="app-sidebar"
      style={railStyle}
      onMouseEnter={() => updateHovered(true)}
      onMouseLeave={() => updateHovered(false)}
      onFocus={() => updateHovered(true)}
      onBlur={onBlur}
    >
      <aside
        data-slot="sidebar-panel"
        className={cn(
          'tw:sticky tw:top-0 tw:hidden tw:h-screen tw:flex-col tw:border-e tw:border-border tw:bg-sidebar tw:transition-[width] tw:duration-200 tw:md:flex',
          railCollapsed ? 'tw:w-[72px]' : 'tw:w-[220px]',
          !railCollapsed && !pinned && 'tw:shadow-xl',
        )}
      >
        <div
          data-slot="sidebar-header"
          className={cn(
            'tw:flex tw:h-14 tw:shrink-0 tw:items-center tw:border-b tw:border-border',
            railCollapsed ? 'tw:justify-center' : 'tw:justify-between tw:ps-4 tw:pe-2',
          )}
        >
          {railCollapsed ? (
            <img src={infinixLogo} alt="" width={28} height={28} className="tw:rounded-md" />
          ) : (
            <>
              <Brand />
              <div data-slot="brand-actions" className="tw:flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('menu.pinSidebar')}
                  aria-pressed={pinned}
                  title={t(pinned ? 'menu.unpinSidebar' : 'menu.pinSidebar')}
                  onClick={togglePinned}
                >
                  {pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                </Button>
                <ThemeCycleButton id="theme-cycle" />
              </div>
            </>
          )}
        </div>
        <CommandTrigger collapsed={railCollapsed} onOpen={openCommandPalette} />
        <NavList
          items={navItems}
          selectedKey={selectedKey}
          openKeys={openKeys}
          collapsed={railCollapsed}
          onToggle={toggleGroup}
        />
        <SidebarFooter version={panelVersion} collapsed={railCollapsed} />
      </aside>

      <Sheet
        bare
        side="start"
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title={t('menu.openMenu')}
        className="tw:w-[min(82vw,300px)] tw:bg-sidebar"
      >
        <div
          data-slot="sidebar-header"
          className="tw:flex tw:h-14 tw:shrink-0 tw:items-center tw:justify-between tw:border-b tw:border-border tw:ps-4 tw:pe-2"
        >
          <Brand />
          <div data-slot="brand-actions" className="tw:flex">
            <ThemeCycleButton id="theme-cycle-drawer" />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('close')}
              onClick={() => setDrawerOpen(false)}
            >
              <X aria-hidden />
            </Button>
          </div>
        </div>
        <CommandTrigger
          collapsed={false}
          onOpen={() => {
            setDrawerOpen(false);
            openCommandPalette();
          }}
        />
        <NavList
          items={navItems}
          selectedKey={selectedKey}
          openKeys={openKeys}
          onToggle={toggleGroup}
          onNavigate={() => setDrawerOpen(false)}
        />
        <SidebarFooter version={panelVersion} />
      </Sheet>

      {!drawerOpen && (
        <Button
          variant="outline"
          size="icon"
          className="tw:fixed tw:start-3 tw:top-3 tw:z-[900] tw:shadow-md tw:md:hidden"
          aria-label={t('menu.openMenu')}
          onClick={() => setDrawerOpen(true)}
        >
          <Menu aria-hidden />
        </Button>
      )}
    </div>
  );
}
