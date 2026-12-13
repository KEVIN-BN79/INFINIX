import { lazy } from 'react';
import type { ComponentType } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleHelp,
  CloudUpload,
  Code,
  Globe,
  LayoutDashboard,
  Network,
  Route,
  Settings,
  ShoppingCart,
  Tags,
  Users,
  Waypoints,
  Wrench,
} from 'lucide-react';

const IndexPage = lazy(() => import('@/pages/index/IndexPage'));
const InboundsPage = lazy(() => import('@/pages/inbounds/InboundsEntry'));
const ClientsPage = lazy(() => import('@/pages/clients/ClientsPage'));
const GroupsPage = lazy(() => import('@/pages/groups/GroupsPage'));
const NodesPage = lazy(() => import('@/pages/nodes/NodesPage'));
const TrafficMapPage = lazy(() => import('@/pages/traffic-map/TrafficMapPage'));
const HostsPage = lazy(() => import('@/pages/hosts/HostsPage'));
const SettingsPage = lazy(() => import('@/pages/settings/SettingsPage'));
const XrayPage = lazy(() => import('@/pages/xray/XrayPage'));
const ApiDocsPage = lazy(() => import('@/pages/api-docs/ApiDocsPage'));
const ShopPage = lazy(() => import('@/pages/shop/ShopPage'));
const MigrationPage = lazy(() => import('@/pages/migration/MigrationPage'));
const HelpPage = lazy(() => import('@/pages/help/HelpPage'));

export interface PanelRoute {
  path: string;
  titleKey: string;
  icon: ComponentType<{ 'aria-hidden'?: boolean }>;
  component: ComponentType;
}

// The router, the sidebar, the page titles and the command palette all read this list, so a
// page cannot go missing from one of them.
export const PANEL_ROUTES: PanelRoute[] = [
  { path: '/', titleKey: 'menu.dashboard', icon: LayoutDashboard, component: IndexPage },
  { path: '/inbounds', titleKey: 'menu.inbounds', icon: ArrowDownToLine, component: InboundsPage },
  { path: '/clients', titleKey: 'menu.clients', icon: Users, component: ClientsPage },
  { path: '/groups', titleKey: 'menu.groups', icon: Tags, component: GroupsPage },
  { path: '/nodes', titleKey: 'menu.nodes', icon: Network, component: NodesPage },
  {
    path: '/traffic-map',
    titleKey: 'menu.trafficMap',
    icon: Waypoints,
    component: TrafficMapPage,
  },
  { path: '/hosts', titleKey: 'menu.hosts', icon: Globe, component: HostsPage },
  { path: '/shop', titleKey: 'menu.shop', icon: ShoppingCart, component: ShopPage },
  {
    path: '/migration',
    titleKey: 'menu.migration',
    icon: CloudUpload,
    component: MigrationPage,
  },
  { path: '/outbound', titleKey: 'menu.outbounds', icon: ArrowUpFromLine, component: XrayPage },
  { path: '/routing', titleKey: 'menu.routing', icon: Route, component: XrayPage },
  { path: '/settings', titleKey: 'menu.settings', icon: Settings, component: SettingsPage },
  { path: '/xray', titleKey: 'menu.xray', icon: Wrench, component: XrayPage },
  { path: '/api-docs', titleKey: 'menu.apiDocs', icon: Code, component: ApiDocsPage },
  { path: '/help', titleKey: 'menu.help', icon: CircleHelp, component: HelpPage },
];

export const PANEL_ROUTE_PATHS = PANEL_ROUTES.map((route) => route.path);

export const PANEL_TITLE_KEYS: Record<string, string> = Object.fromEntries(
  PANEL_ROUTES.map((route) => [route.path, route.titleKey]),
);
