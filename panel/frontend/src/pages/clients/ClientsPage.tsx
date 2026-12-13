import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ConfigProvider, Layout, Modal, Result, Spin, message } from 'antd';
import {
  Ban,
  CircleCheck,
  Clock,
  Download,
  EllipsisVertical,
  Info,
  Link2,
  ListFilter,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  Tag as TagIcon,
  Trash2,
  Unlink,
  Upload,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/shadcn/badge';
import type { BadgeVariant } from '@/components/shadcn/badge';
import { Button } from '@/components/shadcn/button';
import { Card } from '@/components/shadcn/card';
import { cn } from '@/components/shadcn/cn';
import { Checkbox, Select, Switch } from '@/components/shadcn/controls';
import { DataTable, Pager } from '@/components/shadcn/data-table';
import type { Column } from '@/components/shadcn/data-table';
import { SearchInput } from '@/components/shadcn/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from '@/components/shadcn/overlay';

import { useTheme } from '@/hooks/useTheme';
import { formatInboundLabel } from '@/lib/inbounds/label';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useWebSocket } from '@/hooks/useWebSocket';
import { useClients } from '@/hooks/useClients';
import { useAllSettings } from '@/api/queries/useAllSettings';
import { parseEmails } from '@/pages/openvpn/tunnel';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import { useHostsQuery } from '@/api/queries/useHostsQuery';
import { useDatepicker } from '@/hooks/useDatepicker';
import type {
  ClientRecord,
  InboundOption,
  ExternalLink,
  ExternalLinkInput,
} from '@/hooks/useClients';
import ClientTrafficCell from '@/components/clients/ClientTrafficCell';
import ClientSpeedTag, { isActiveSpeed } from '@/components/clients/ClientSpeedTag';
import ClientCardComment from '@/components/clients/ClientCardComment';
import AppSidebar from '@/layouts/AppSidebar';
import { IntlUtil, SizeFormatter } from '@/utils';
import { setMessageInstance } from '@/utils/messageBus';
import { LazyMount } from '@/components/utility';
import { SPEED_COLUMN_WIDTH } from '@/components/utility/speedTagStyle';
const ClientFormModal = lazy(() => import('./ClientFormModal'));
const ClientInfoModal = lazy(() => import('./ClientInfoModal'));
const ClientQrModal = lazy(() => import('./ClientQrModal'));
const ClientBulkAddModal = lazy(() => import('./ClientBulkAddModal'));
const ClientBulkAdjustModal = lazy(() => import('./ClientBulkAdjustModal'));
const FilterDrawer = lazy(() => import('./FilterDrawer'));
const SubLinksModal = lazy(() => import('./SubLinksModal'));
const BulkAddToGroupModal = lazy(() => import('./BulkAddToGroupModal'));
const BulkAttachInboundsModal = lazy(() => import('./BulkAttachInboundsModal'));
const BulkDetachInboundsModal = lazy(() => import('./BulkDetachInboundsModal'));
const TextModal = lazy(() => import('@/components/feedback/TextModal'));
const PromptModal = lazy(() => import('@/components/feedback/PromptModal'));
import { ClientInboundChips, ClientRowActions } from './RowCells';
import ClientColumnPicker from './ClientColumnPicker';
import { clientColumnOptions, hideClientColumns, useHiddenClientColumns } from './columnVisibility';
import { emptyFilters, activeFilterCount } from './filters';
import type { ClientFilters } from './filters';
import './ClientsPage.css';

const FILTER_STATE_KEY = 'clientsFilterState';
const DISABLED_PAGE_SIZE = 200;
const DEFAULT_TABLE_PAGE_SIZE = 25;

// The server sends exact counters but caps the email arrays behind them, so a
// panel with thousands of depleted clients neither ships nor renders them all.
// The trailing chip reports what the popover left out.
function ClientEmailList({ emails, total }: { emails: string[]; total: number }) {
  const hidden = total - emails.length;
  return (
    <div className="client-email-list">
      {emails.map((e) => (
        <div key={e}>{e}</div>
      ))}
      {hidden > 0 && <div className="client-email-more">+{hidden}</div>}
    </div>
  );
}

interface SummaryStatProps {
  title: string;
  value: number;
  dot?: string;
  emails?: string[];
  selected?: boolean;
  onSelect: () => void;
}

/** A counter that filters the list when pressed; its email list opens from the corner button. */
function SummaryStat({ title, value, dot, emails, selected = false, onSelect }: SummaryStatProps) {
  return (
    <Card className={cn('tw:relative', selected && 'tw:border-primary tw:bg-primary/5')}>
      <button
        data-slot="summary-stat"
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="tw:flex tw:w-full tw:cursor-pointer tw:flex-col tw:items-start tw:gap-1 tw:rounded-xl tw:px-4 tw:py-3 tw:text-start tw:outline-none tw:focus-visible:ring-2 tw:focus-visible:ring-ring"
      >
        <span className="tw:flex tw:items-center tw:gap-2 tw:text-[13px] tw:text-muted-foreground">
          {dot && <span className={`dot ${dot}`} />}
          {title}
        </span>
        <span className="tw:text-2xl tw:leading-8 tw:font-semibold tw:tabular-nums">{value}</span>
      </button>
      {emails && value > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="tw:absolute tw:end-1.5 tw:top-1.5 tw:text-muted-foreground"
              aria-label={`${title}: ${value}`}
            >
              <Users aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end">
            <ClientEmailList emails={emails} total={value} />
          </PopoverContent>
        </Popover>
      )}
    </Card>
  );
}

type Bucket = 'active' | 'deactive' | 'depleted' | 'expiring';

interface PersistedFilterState {
  searchKey: string;
  filters: ClientFilters;
  sort: string;
  // The page size resolved on the previous visit. Without it the first list
  // request has to wait for /setting/defaultSettings just to learn how many rows
  // to ask for, which serialises two round trips on every load.
  pageSize: number | null;
}

const INBOUND_PROTOCOL_COLORS: Record<string, string> = {
  vless: '#3b82f6',
  vmess: '#6366f1',
  trojan: '#f97316',
  shadowsocks: '#ec4899',
  hysteria: '#06b6d4',
  hysteria2: '#22c55e',
  wireguard: '#eab308',
  amneziawg: '#facc15',
  http: '#a855f7',
  mixed: '#84cc16',
  tunnel: '#fb923c',
  tuic: '#f59e0b',
};
const PAGE_SIZES = [10, 25, 50, 100, 200];
const INBOUND_CHIP_LIMIT = 1;
// A shared empty array keeps the memoised chip cell from seeing a fresh prop for
// every unattached client on every render.
const EMPTY_INBOUND_IDS: number[] = [];

function readFilterState(): PersistedFilterState {
  try {
    const raw = JSON.parse(localStorage.getItem(FILTER_STATE_KEY) || '{}');
    const fromRaw = (raw.filters ?? {}) as Partial<ClientFilters>;
    return {
      searchKey: typeof raw.searchKey === 'string' ? raw.searchKey : '',
      filters: {
        ...emptyFilters(),
        ...fromRaw,
        buckets: Array.isArray(fromRaw.buckets) ? fromRaw.buckets : [],
        protocols: Array.isArray(fromRaw.protocols) ? fromRaw.protocols : [],
        inboundIds: Array.isArray(fromRaw.inboundIds) ? fromRaw.inboundIds : [],
        nodeIds: Array.isArray(fromRaw.nodeIds) ? fromRaw.nodeIds : [],
        groups: Array.isArray(fromRaw.groups) ? fromRaw.groups : [],
      },
      sort: typeof raw.sort === 'string' ? raw.sort : '',
      pageSize: typeof raw.pageSize === 'number' && raw.pageSize > 0 ? raw.pageSize : null,
    };
  } catch {
    return { searchKey: '', filters: emptyFilters(), sort: '', pageSize: null };
  }
}

function gbToBytes(gb: number | undefined): number {
  if (!gb || gb <= 0) return 0;
  return Math.round(gb * 1024 * 1024 * 1024);
}

const SORT_OPTIONS: {
  value: string;
  column: string;
  order: 'ascend' | 'descend';
  labelKey: string;
}[] = [
  {
    value: 'createdAt:ascend',
    column: 'createdAt',
    order: 'ascend',
    labelKey: 'pages.clients.sortOldest',
  },
  {
    value: 'createdAt:descend',
    column: 'createdAt',
    order: 'descend',
    labelKey: 'pages.clients.sortNewest',
  },
  {
    value: 'updatedAt:descend',
    column: 'updatedAt',
    order: 'descend',
    labelKey: 'pages.clients.sortRecentlyUpdated',
  },
  {
    value: 'lastOnline:descend',
    column: 'lastOnline',
    order: 'descend',
    labelKey: 'pages.clients.sortRecentlyOnline',
  },
  {
    value: 'email:ascend',
    column: 'email',
    order: 'ascend',
    labelKey: 'pages.clients.sortEmailAZ',
  },
  {
    value: 'email:descend',
    column: 'email',
    order: 'descend',
    labelKey: 'pages.clients.sortEmailZA',
  },
  {
    value: 'traffic:descend',
    column: 'traffic',
    order: 'descend',
    labelKey: 'pages.clients.sortMostTraffic',
  },
  {
    value: 'remaining:descend',
    column: 'remaining',
    order: 'descend',
    labelKey: 'pages.clients.sortHighestRemaining',
  },
  {
    value: 'expiryTime:ascend',
    column: 'expiryTime',
    order: 'ascend',
    labelKey: 'pages.clients.sortExpiringSoonest',
  },
];

const DEFAULT_SORT = SORT_OPTIONS[0];

function sortValueFor(column: string | null, order: 'ascend' | 'descend' | null): string {
  if (!column || !order) return DEFAULT_SORT.value;
  return `${column}:${order}`;
}

export default function ClientsPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const { allSetting: tunnelSetting } = useAllSettings();
  const tunnelAccess = useMemo(() => {
    const lower = (raw: string) => new Set(parseEmails(raw).map((e) => e.toLowerCase()));
    return { openvpn: lower(tunnelSetting.openvpnClients), l2tp: lower(tunnelSetting.l2tpClients) };
  }, [tunnelSetting.openvpnClients, tunnelSetting.l2tpClients]);
  const { datepicker } = useDatepicker();
  const { isMobile } = useMediaQuery();
  const [modal, modalContextHolder] = Modal.useModal();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);

  const {
    clients,
    total,
    filtered,
    summary,
    allGroups,
    setQuery,
    inbounds,
    onlines,
    transitioning,
    fetched,
    fetchError,
    subSettings,
    tgBotEnable,
    expireDiff,
    trafficDiff,
    pageSize,
    settingsReady,
    create,
    update,
    remove,
    bulkDelete,
    bulkAdjust,
    bulkEnable,
    bulkDisable,
    bulkAddToGroup,
    bulkRemoveFromGroup,
    attach,
    setExternalLinks,
    bulkAttach,
    detach,
    bulkDetach,
    resetTraffic,
    resetAllTraffics,
    delDepleted,
    delOrphans,
    exportClients,
    importClients,
    setEnable,
    clientSpeed,
    applyTrafficEvent,
    applyClientStatsEvent,
    refresh,
    hydrate,
  } = useClients();

  useWebSocket({
    traffic: applyTrafficEvent,
    client_stats: applyClientStatsEvent,
  });

  // Node list for the Nodes filter; the section only renders when the panel
  // actually manages nodes (#4997).
  const { nodes } = useNodesQuery();
  // Tunnel configs advertise these Hosts, so an empty list must mean "no hosts"
  // and not "not loaded yet" — the page gate waits for it.
  const {
    hosts,
    fetched: hostsFetched,
    fetchError: hostsFetchError,
    refetch: refetchHosts,
  } = useHostsQuery();
  const hostsError = hosts.length > 0 ? '' : hostsFetchError;

  const [togglingEmail, setTogglingEmail] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'add' | 'edit'>('add');
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);
  const [editingAttachedIds, setEditingAttachedIds] = useState<number[]>([]);
  const [editingExternalLinks, setEditingExternalLinks] = useState<ExternalLink[]>([]);
  const [editingTunnelAllowedIPs, setEditingTunnelAllowedIPs] = useState<Record<number, string>>(
    {},
  );
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoClient, setInfoClient] = useState<ClientRecord | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrClient, setQrClient] = useState<ClientRecord | null>(null);
  const [viewingTunnelAllowedIPs, setViewingTunnelAllowedIPs] = useState<Record<number, string>>(
    {},
  );
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [bulkAdjustOpen, setBulkAdjustOpen] = useState(false);
  const [subLinksOpen, setSubLinksOpen] = useState(false);
  const [bulkGroupOpen, setBulkGroupOpen] = useState(false);
  const [bulkAttachOpen, setBulkAttachOpen] = useState(false);
  const [bulkDetachOpen, setBulkDetachOpen] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);

  const [textOpen, setTextOpen] = useState(false);
  const [textTitle, setTextTitle] = useState('');
  const [textContent, setTextContent] = useState('');
  const [textFileName, setTextFileName] = useState('');
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptTitle, setPromptTitle] = useState('');
  const [promptOkText, setPromptOkText] = useState('');
  const [promptInitial, setPromptInitial] = useState('');
  const [promptLoading, setPromptLoading] = useState(false);
  const [promptHandler, setPromptHandler] = useState<
    ((value: string) => Promise<boolean | void> | boolean | void) | null
  >(null);

  const initial = readFilterState();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const searchParam = searchParams.get('search');
  const [searchKey, setSearchKey] = useState(
    searchParam !== null ? searchParam : initial.searchKey,
  );
  const [filters, setFilters] = useState<ClientFilters>(initial.filters);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  const initialSort = SORT_OPTIONS.find((o) => o.value === initial.sort) ?? DEFAULT_SORT;
  const [sortColumn, setSortColumn] = useState<string | null>(initialSort.column);
  const [sortOrder, setSortOrder] = useState<'ascend' | 'descend' | null>(initialSort.order);
  const [currentPage, setCurrentPage] = useState(1);
  // Derived, not mirrored into state by an effect: an effect lags one render
  // behind the settings arriving, and that lag is what made the page fetch the
  // list once with the placeholder size and again with the real one.
  const [pageSizeChoice, setPageSizeChoice] = useState<number | null>(null);
  const settingsPageSize = settingsReady ? (pageSize > 0 ? pageSize : DISABLED_PAGE_SIZE) : null;
  // Last visit's resolved size stands in until the settings land, so the list
  // request goes out with the page mount instead of queueing behind them. If the
  // admin has since changed the setting the authoritative value replaces it and
  // costs one refetch — only on the load that follows the change. Null means
  // nothing is known yet, which is the one case worth waiting for.
  const resolvedPageSize = pageSizeChoice ?? settingsPageSize ?? initial.pageSize;
  const tablePageSize = resolvedPageSize ?? DEFAULT_TABLE_PAGE_SIZE;
  // debouncedSearch lags behind the input so we don't spam the server on every
  // keystroke; the search box still feels instant locally.
  const [debouncedSearch, setDebouncedSearch] = useState(searchKey);
  const [prevLocationKey, setPrevLocationKey] = useState(location.key);

  if (location.key !== prevLocationKey) {
    setPrevLocationKey(location.key);
    if (searchParam !== null) {
      setSearchKey(searchParam);
      setDebouncedSearch(searchParam);
    }
  }

  useEffect(() => {
    localStorage.setItem(
      FILTER_STATE_KEY,
      JSON.stringify({
        searchKey,
        filters,
        sort: sortValueFor(sortColumn, sortOrder),
        // Only ever persist a size we actually resolved, never the render fallback.
        pageSize: resolvedPageSize,
      }),
    );
  }, [searchKey, filters, sortColumn, sortOrder, resolvedPageSize]);

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(searchKey), 300);
    return () => window.clearTimeout(handle);
  }, [searchKey]);

  // A filter or sort change returns to page 1 — otherwise an empty result set
  // on a high page number leaves the user staring at "no clients".
  const [pagedFor, setPagedFor] = useState({ debouncedSearch, filters, sortColumn, sortOrder });
  if (
    pagedFor.debouncedSearch !== debouncedSearch ||
    pagedFor.filters !== filters ||
    pagedFor.sortColumn !== sortColumn ||
    pagedFor.sortOrder !== sortOrder
  ) {
    setPagedFor({ debouncedSearch, filters, sortColumn, sortOrder });
    setCurrentPage(1);
  }

  // The node filter maps onto inbound ids client-side (#4997): the paging API
  // already accepts an inbound CSV, so nodes never have to reach the backend.
  // Sentinel 0 = "local panel" (inbounds without a nodeId).
  const effectiveInboundCsv = useMemo(() => {
    if (!filters.nodeIds.length) return filters.inboundIds.join(',');
    const nodeSet = new Set(filters.nodeIds);
    const nodeInboundIds = inbounds.filter((ib) => nodeSet.has(ib.nodeId ?? 0)).map((ib) => ib.id);
    const pool = filters.inboundIds.length
      ? nodeInboundIds.filter((id) => filters.inboundIds.includes(id))
      : nodeInboundIds;
    // Nothing matches the selected nodes: send an impossible id so the filter
    // yields an honest empty result instead of being silently ignored.
    return pool.length ? pool.join(',') : '-1';
  }, [filters.nodeIds, filters.inboundIds, inbounds]);

  useEffect(() => {
    // With no remembered size and no settings yet, any query we build would be a
    // guess, and issuing it costs a full server round trip that is thrown away as
    // soon as the real size arrives.
    if (resolvedPageSize === null) return;
    setQuery({
      page: currentPage,
      pageSize: tablePageSize,
      search: debouncedSearch,
      filter: filters.buckets.join(','),
      protocol: filters.protocols.join(','),
      inbound: effectiveInboundCsv,
      expiryFrom: filters.expiryFrom,
      expiryTo: filters.expiryTo,
      usageFrom: gbToBytes(filters.usageFromGB),
      usageTo: gbToBytes(filters.usageToGB),
      autoRenew: filters.autoRenew || undefined,
      hasTgId: filters.hasTgId || undefined,
      hasComment: filters.hasComment || undefined,
      group: filters.groups.join(',') || undefined,
      sort: sortColumn || undefined,
      order: sortOrder || undefined,
    });
  }, [
    setQuery,
    resolvedPageSize,
    currentPage,
    tablePageSize,
    debouncedSearch,
    filters,
    effectiveInboundCsv,
    sortColumn,
    sortOrder,
  ]);

  const activeCount = activeFilterCount(filters);

  // Row handlers take an email and look the row up here at call time. Keying
  // them on the record object instead would defeat the memoised cells: every
  // traffic push replaces the row object of every client whose counters moved,
  // so the memo would miss on exactly the rows that are busy. Reading through
  // the ref also means a modal opened mid-poll shows current usage.
  const clientsByEmail = useMemo(() => {
    const map = new Map<string, ClientRecord>();
    for (const c of clients) map.set(c.email, c);
    return map;
  }, [clients]);
  const rowsByEmail = useRef(clientsByEmail);
  useEffect(() => {
    rowsByEmail.current = clientsByEmail;
  }, [clientsByEmail]);

  const onlineSet = useMemo(() => new Set(onlines || []), [onlines]);
  const inboundsById = useMemo(() => {
    const out: Record<number, InboundOption> = {};
    for (const ib of inbounds) out[ib.id] = ib;
    return out;
  }, [inbounds]);

  const protocolOptions = useMemo(() => {
    const values = new Set<string>(
      (inbounds || []).map((i) => i.protocol).filter((x): x is string => !!x),
    );
    return [...values].sort();
  }, [inbounds]);

  const groupOptions = useMemo(() => {
    const values = new Set<string>(allGroups);
    for (const g of filters.groups) values.add(g);
    return [...values].sort((a, b) => a.localeCompare(b));
  }, [allGroups, filters.groups]);

  const isOnline = useCallback((email: string) => !!email && onlineSet.has(email), [onlineSet]);

  function inboundLabel(id: number) {
    const ib = inboundsById[id];
    return formatInboundLabel(ib?.tag, ib?.remark);
  }

  const clientBucket = useCallback(
    (row: ClientRecord | null | undefined): Bucket | null => {
      if (!row) return null;
      const traffic = row.traffic || {};
      const used = (traffic.up || 0) + (traffic.down || 0);
      const total = row.totalGB || 0;
      const now = Date.now();
      const expired = (row.expiryTime ?? 0) > 0 && (row.expiryTime ?? 0) <= now;
      const exhausted = total > 0 && used >= total;
      if (expired || exhausted) return 'depleted';
      if (!row.enable) return 'deactive';
      const nearExpiry =
        (row.expiryTime ?? 0) > 0 && (row.expiryTime ?? 0) - now < (expireDiff || 0);
      const nearLimit = total > 0 && total - used < (trafficDiff || 0);
      if (nearExpiry || nearLimit) return 'expiring';
      return 'active';
    },
    [expireDiff, trafficDiff],
  );

  function bucketDot(bucket: Bucket | null): string {
    if (bucket === 'depleted') return 'dot-red';
    if (bucket === 'expiring') return 'dot-orange';
    return bucket === 'active' ? 'dot-green' : 'dot-gray';
  }

  // The list page renders rows the server already sorted, filtered, and
  // paginated. Local filtering is gone — keep the variable name so the rest
  // of the file (table dataSource, mobile cards, select-all) doesn't need
  // a rename.
  const filteredClients = clients;

  // Sort is server-side now; the page already arrives in the requested
  // order, so we just hand it through.
  const sortedClients = filteredClients;

  function remainingLabel(row: ClientRecord) {
    const total = row.totalGB || 0;
    if (total <= 0) return '∞';
    const used = (row.traffic?.up || 0) + (row.traffic?.down || 0);
    const r = total - used;
    return r > 0 ? SizeFormatter.sizeFormat(r) : '0';
  }

  function remainingColor(row: ClientRecord): BadgeVariant {
    const total = row.totalGB || 0;
    if (total <= 0) return 'secondary';
    const used = (row.traffic?.up || 0) + (row.traffic?.down || 0);
    const ratio = used / total;
    if (ratio >= 1) return 'destructive';
    if (ratio >= 0.85) return 'warning';
    return 'success';
  }

  function expiryLabel(row: ClientRecord) {
    if (!row.expiryTime) return '∞';
    if (row.expiryTime < 0) {
      const days = Math.round(row.expiryTime / -86400000);
      return `${t('pages.clients.delayedStart')}: ${days}d`;
    }
    return IntlUtil.formatDate(row.expiryTime, datepicker);
  }

  function expiryRelative(row: ClientRecord) {
    if (!row.expiryTime) return '';
    if (row.expiryTime < 0) {
      const days = Math.round(row.expiryTime / -86400000);
      return `${days}d`;
    }
    return IntlUtil.formatRelativeTime(row.expiryTime);
  }

  function expiryColor(row: ClientRecord): BadgeVariant {
    if (!row.expiryTime) return 'secondary';
    if (row.expiryTime < 0) return 'default';
    const now = Date.now();
    if (row.expiryTime <= now) return 'destructive';
    if (row.expiryTime - now < 86400 * 1000 * 3) return 'warning';
    return 'success';
  }

  async function onToggleEnable(row: ClientRecord, next: boolean) {
    setTogglingEmail(row.email);
    try {
      const msg = await setEnable(row, next);
      if (!msg?.success) {
        messageApi.error(msg?.msg || t('somethingWentWrong'));
      }
    } finally {
      setTogglingEmail(null);
    }
  }

  function onAdd() {
    setFormMode('add');
    setEditingClient(null);
    setEditingAttachedIds([]);
    setEditingExternalLinks([]);
    setEditingTunnelAllowedIPs({});
    setFormOpen(true);
  }

  const onEdit = useCallback(
    async (email: string) => {
      const row = rowsByEmail.current.get(email);
      if (!row) return;
      setFormMode('edit');
      // Paged list omits per-client secrets to keep the row payload tiny;
      // edit needs them, so fetch the full record first.
      const full = await hydrate(row.email);
      const merged: ClientRecord = full ? { ...row, ...full.client } : { ...row };
      setEditingClient(merged);
      const ids = full?.inboundIds ?? (Array.isArray(row.inboundIds) ? row.inboundIds : []);
      setEditingAttachedIds([...ids]);
      setEditingExternalLinks(Array.isArray(full?.externalLinks) ? [...full.externalLinks] : []);
      setEditingTunnelAllowedIPs(full?.tunnelAllowedIPs ?? {});
      setFormOpen(true);
    },
    [hydrate],
  );

  // ?edit=<email> (from the OpenVPN/L2TP users table) opens that client's form once it loads.
  const editParam = searchParams.get('edit');
  const editOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!editParam || editOpened.current === editParam || !clientsByEmail.has(editParam)) return;
    editOpened.current = editParam;
    void onEdit(editParam);
  }, [editParam, clientsByEmail, onEdit]);

  const onDelete = useCallback(
    (email: string) => {
      const row = rowsByEmail.current.get(email);
      if (!row) return;
      modal.confirm({
        title: t('pages.clients.deleteConfirmTitle', { email: row.email }),
        content: t('pages.clients.deleteConfirmContent'),
        okText: t('delete'),
        okType: 'danger',
        cancelText: t('cancel'),
        onOk: async () => {
          const msg = await remove(row.email);
          if (msg?.success) messageApi.success(t('pages.clients.toasts.deleted'));
        },
      });
    },
    [modal, t, remove, messageApi],
  );

  const onResetTraffic = useCallback(
    (email: string) => {
      const row = rowsByEmail.current.get(email);
      if (!row?.email) {
        messageApi.warning(t('pages.clients.resetNotPossible'));
        return;
      }
      modal.confirm({
        title: `${t('pages.inbounds.resetTraffic')} — ${row.email}`,
        content: t('pages.inbounds.resetTrafficContent'),
        okText: t('reset'),
        cancelText: t('cancel'),
        onOk: async () => {
          const msg = await resetTraffic(row);
          if (msg?.success) messageApi.success(t('pages.clients.toasts.trafficReset'));
        },
      });
    },
    [modal, t, resetTraffic, messageApi],
  );

  const onShowInfo = useCallback(
    async (email: string) => {
      const row = rowsByEmail.current.get(email);
      if (!row) return;
      const full = await hydrate(row.email);
      setInfoClient(full ? { ...row, ...full.client, inboundIds: full.inboundIds } : row);
      setViewingTunnelAllowedIPs(full?.tunnelAllowedIPs ?? {});
      setInfoOpen(true);
    },
    [hydrate],
  );

  const onShowQr = useCallback(
    async (email: string) => {
      const row = rowsByEmail.current.get(email);
      if (!row) return;
      const full = await hydrate(row.email);
      setQrClient(full ? { ...row, ...full.client, inboundIds: full.inboundIds } : row);
      setViewingTunnelAllowedIPs(full?.tunnelAllowedIPs ?? {});
      setQrOpen(true);
    },
    [hydrate],
  );

  const [refreshing, setRefreshing] = useState(false);
  const onRefreshClick = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([refresh(), refetchHosts()]);
    } finally {
      setRefreshing(false);
    }
  }, [refresh, refetchHosts]);

  const openText = useCallback((opts: { title: string; content: string; fileName?: string }) => {
    setTextTitle(opts.title);
    setTextContent(opts.content);
    setTextFileName(opts.fileName || '');
    setTextOpen(true);
  }, []);

  const openPrompt = useCallback(
    (opts: {
      title: string;
      okText?: string;
      value?: string;
      confirm: (value: string) => Promise<boolean | void> | boolean | void;
    }) => {
      setPromptTitle(opts.title);
      setPromptOkText(opts.okText || t('confirm'));
      setPromptInitial(opts.value || '');
      setPromptHandler(() => opts.confirm);
      setPromptOpen(true);
    },
    [t],
  );

  const onPromptConfirm = useCallback(
    async (value: string) => {
      if (!promptHandler) {
        setPromptOpen(false);
        return;
      }
      setPromptLoading(true);
      try {
        const ok = await promptHandler(value);
        if (ok !== false) setPromptOpen(false);
      } finally {
        setPromptLoading(false);
      }
    },
    [promptHandler],
  );

  function onResetAllTraffics() {
    modal.confirm({
      title: t('pages.clients.resetAllTrafficsTitle'),
      content: t('pages.clients.resetAllTrafficsContent'),
      okText: t('reset'),
      okType: 'danger',
      cancelText: t('cancel'),
      onOk: async () => {
        const msg = await resetAllTraffics();
        if (msg?.success) messageApi.success(t('pages.clients.toasts.allTrafficsReset'));
      },
    });
  }

  function onDelDepleted() {
    modal.confirm({
      title: t('pages.clients.delDepletedConfirmTitle'),
      content: t('pages.clients.delDepletedConfirmContent'),
      okText: t('delete'),
      okType: 'danger',
      cancelText: t('cancel'),
      onOk: async () => {
        const msg = await delDepleted();
        if (msg?.success) {
          const deleted = msg.obj?.deleted ?? 0;
          messageApi.success(t('pages.clients.toasts.delDepleted', { count: deleted }));
        }
      },
    });
  }

  function onDeleteOrphans() {
    modal.confirm({
      title: t('pages.clients.delOrphansConfirmTitle'),
      content: t('pages.clients.delOrphansConfirmContent'),
      okText: t('delete'),
      okType: 'danger',
      cancelText: t('cancel'),
      onOk: async () => {
        const msg = await delOrphans();
        if (msg?.success) {
          const deleted = msg.obj?.deleted ?? 0;
          messageApi.success(t('pages.clients.toasts.delOrphans', { count: deleted }));
        }
      },
    });
  }

  async function onExportClients() {
    const items = await exportClients();
    if (!items) return;
    openText({
      title: t('pages.clients.exportClients'),
      content: JSON.stringify(items, null, 2),
      fileName: 'clients-export.json',
    });
  }

  function onImportClients() {
    openPrompt({
      title: t('pages.clients.importClients'),
      okText: t('pages.clients.import'),
      value: '',
      confirm: async (value) => {
        const msg = await importClients(value);
        if (!msg?.success) return false;
        const created = msg.obj?.created ?? 0;
        const skipped = msg.obj?.skipped ?? [];
        if (skipped.length === 0) {
          messageApi.success(t('pages.clients.toasts.imported', { count: created }));
        } else {
          const firstError = skipped[0]?.reason ?? '';
          messageApi.warning(
            firstError
              ? `${t('pages.clients.toasts.importedMixed', { ok: created, failed: skipped.length })} — ${firstError}`
              : t('pages.clients.toasts.importedMixed', { ok: created, failed: skipped.length }),
          );
        }
        return true;
      },
    });
  }

  function onBulkUngroup() {
    const emails = [...selectedRowKeys];
    if (emails.length === 0) return;
    modal.confirm({
      title: t('pages.clients.ungroupConfirmTitle', { count: emails.length }),
      content: t('pages.clients.ungroupConfirmContent'),
      okText: t('confirm'),
      okType: 'danger',
      cancelText: t('cancel'),
      onOk: async () => {
        const msg = await bulkRemoveFromGroup(emails);
        if (msg?.success) {
          setSelectedRowKeys([]);
          const affected =
            (msg.obj as { affected?: number } | undefined)?.affected ?? emails.length;
          messageApi.success(t('pages.clients.ungroupSuccessToast', { count: affected }));
        }
      },
    });
  }

  function onBulkSetEnable(enable: boolean) {
    const emails = [...selectedRowKeys];
    if (emails.length === 0) return;
    modal.confirm({
      title: t(
        enable ? 'pages.clients.bulkEnableConfirmTitle' : 'pages.clients.bulkDisableConfirmTitle',
        { count: emails.length },
      ),
      content: t(
        enable
          ? 'pages.clients.bulkEnableConfirmContent'
          : 'pages.clients.bulkDisableConfirmContent',
      ),
      okText: t('confirm'),
      okType: enable ? 'primary' : 'danger',
      cancelText: t('cancel'),
      onOk: async () => {
        const msg = enable ? await bulkEnable(emails) : await bulkDisable(emails);
        setSelectedRowKeys([]);
        const changed = msg?.obj?.changed ?? 0;
        const skipped = msg?.obj?.skipped ?? [];
        const failed = skipped.length;
        const firstError = skipped[0]?.reason ?? msg?.msg ?? '';
        const okKey = enable
          ? 'pages.clients.toasts.bulkEnabled'
          : 'pages.clients.toasts.bulkDisabled';
        const mixedKey = enable
          ? 'pages.clients.toasts.bulkEnabledMixed'
          : 'pages.clients.toasts.bulkDisabledMixed';
        if (failed === 0 && msg?.success) {
          messageApi.success(t(okKey, { count: changed }));
        } else {
          messageApi.warning(
            firstError
              ? `${t(mixedKey, { ok: changed, failed })} — ${firstError}`
              : t(mixedKey, { ok: changed, failed }),
          );
        }
      },
    });
  }

  function onBulkDelete() {
    const emails = [...selectedRowKeys];
    if (emails.length === 0) return;
    modal.confirm({
      title: t('pages.clients.bulkDeleteConfirmTitle', { count: emails.length }),
      content: t('pages.clients.bulkDeleteConfirmContent'),
      okText: t('delete'),
      okType: 'danger',
      cancelText: t('cancel'),
      onOk: async () => {
        const msg = await bulkDelete(emails);
        setSelectedRowKeys([]);
        const ok = msg?.obj?.deleted ?? 0;
        const skipped = msg?.obj?.skipped ?? [];
        const failed = skipped.length;
        const firstError = skipped[0]?.reason ?? msg?.msg ?? '';
        if (failed === 0 && msg?.success) {
          messageApi.success(t('pages.clients.toasts.bulkDeleted', { count: ok }));
        } else {
          messageApi.warning(
            firstError
              ? `${t('pages.clients.toasts.bulkDeletedMixed', { ok, failed })} — ${firstError}`
              : t('pages.clients.toasts.bulkDeletedMixed', { ok, failed }),
          );
        }
      },
    });
  }

  const onSave = useCallback(
    async (
      payload: Record<string, unknown> | { client: Record<string, unknown>; inboundIds: number[] },
      meta:
        | { isEdit: false; email: string; externalLinks: ExternalLinkInput[] }
        | {
            isEdit: true;
            email: string;
            attach: number[];
            detach: number[];
            externalLinks: ExternalLinkInput[];
          },
    ) => {
      if (!meta.isEdit) {
        const createMsg = await create(payload);
        if (!createMsg?.success) return createMsg;
        if (meta.email && meta.externalLinks.length > 0) {
          const r = await setExternalLinks(meta.email, meta.externalLinks);
          if (!r?.success) return r;
        }
        return createMsg;
      }
      const updateMsg = await update(meta.email, payload);
      if (!updateMsg?.success) return updateMsg;
      const rawEmail = (payload as { email?: unknown }).email;
      const emailKey =
        typeof rawEmail === 'string' && rawEmail.trim() ? rawEmail.trim() : meta.email;
      if (Array.isArray(meta.attach) && meta.attach.length > 0) {
        const r = await attach(emailKey, meta.attach);
        if (!r?.success) return r;
      }
      if (Array.isArray(meta.detach) && meta.detach.length > 0) {
        const r = await detach(emailKey, meta.detach);
        if (!r?.success) return r;
      }
      // Always replace the client's external links (an empty set clears them).
      const r = await setExternalLinks(emailKey, meta.externalLinks);
      if (!r?.success) return r;
      return updateMsg;
    },
    [create, update, attach, detach, setExternalLinks],
  );

  const pageClass = useMemo(() => {
    const classes = ['clients-page'];
    if (isDark) classes.push('is-dark');
    if (isUltra) classes.push('is-ultra');
    return classes.join(' ');
  }, [isDark, isUltra]);

  const onPageChange = (page: number, pageSize: number) => {
    setCurrentPage(page);
    if (pageSize !== tablePageSize) setPageSizeChoice(pageSize);
  };

  const baseColumns = useMemo<Column<ClientRecord>[]>(
    () => [
      {
        title: t('pages.clients.actions'),
        key: 'actions',
        width: 200,
        render: (record) => (
          <ClientRowActions
            email={record.email}
            onShowQr={onShowQr}
            onShowInfo={onShowInfo}
            onResetTraffic={onResetTraffic}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ),
      },
      {
        title: t('pages.clients.enabled'),
        key: 'enable',
        width: 80,
        render: (record) => (
          <Switch
            checked={!!record.enable}
            disabled={togglingEmail === record.email}
            aria-label={`${t('pages.clients.enabled')} ${record.email}`}
            onCheckedChange={(next) => onToggleEnable(record, next)}
          />
        ),
      },
      {
        title: t('pages.clients.online'),
        key: 'online',
        width: 90,
        render: (record) => {
          const bucket = clientBucket(record);
          const lastOnline = record.traffic?.lastOnline ?? 0;
          const lastSubFetch = record.traffic?.lastSubFetch ?? 0;
          const lastOnlineTitle = `${t('lastOnline')}: ${lastOnline > 0 ? IntlUtil.formatDate(lastOnline, datepicker) : '-'}\n${t('lastSubFetch')}: ${lastSubFetch > 0 ? IntlUtil.formatDate(lastSubFetch, datepicker) : '-'}`;
          if (bucket === 'depleted')
            return (
              <Tooltip content={lastOnlineTitle}>
                <Badge variant="destructive">{t('depleted')}</Badge>
              </Tooltip>
            );
          if (record.enable && isOnline(record.email))
            return (
              <Badge variant="success">
                <span className="online-dot" />
                {t('pages.clients.online')}
              </Badge>
            );
          if (!record.enable) return <Badge>{t('disabled')}</Badge>;
          if (bucket === 'expiring') return <Badge variant="warning">{t('depletingSoon')}</Badge>;
          return (
            <Tooltip content={lastOnlineTitle}>
              <Badge>{t('pages.clients.offline')}</Badge>
            </Tooltip>
          );
        },
      },
      {
        title: t('pages.clients.client'),
        key: 'email',
        width: 220,
        render: (record) => (
          <div className="email-cell">
            <span className="email">{record.email}</span>
            {record.subId && (
              <span className="sub" title={record.subId}>
                {record.subId}
              </span>
            )}
            <ClientCardComment comment={record.comment} className="sub" />
          </div>
        ),
      },
      {
        title: t('pages.clients.group'),
        key: 'group',
        width: 130,
        hidden: allGroups.length === 0,
        render: (record) => {
          if (!record.group) return <span className="cell-empty">—</span>;
          const isActive = filters.groups.includes(record.group);
          const filterByGroup = () => {
            if (!isActive) setFilters({ ...filters, groups: [...filters.groups, record.group!] });
          };
          return (
            <button
              data-slot="group-chip"
              type="button"
              aria-pressed={isActive}
              onClick={filterByGroup}
              className="tw:max-w-full tw:cursor-pointer tw:truncate tw:rounded-sm tw:border tw:border-primary/25 tw:bg-primary/10 tw:px-2 tw:py-0.5 tw:text-xs tw:font-medium tw:text-primary-text tw:aria-pressed:opacity-60"
            >
              {record.group}
            </button>
          );
        },
      },
      {
        title: t('pages.clients.attachedInbounds'),
        key: 'inboundIds',
        width: 170,
        render: (record) => {
          const email = record.email.toLowerCase();
          const ids = record.inboundIds || EMPTY_INBOUND_IDS;
          const tunnels = [
            tunnelAccess.openvpn.has(email) && 'OpenVPN',
            tunnelAccess.l2tp.has(email) && 'L2TP',
          ].filter((v): v is string => !!v);
          return (
            <div className="tw:flex tw:flex-wrap tw:gap-1">
              {tunnels.map((name) => (
                <Badge key={name} variant="default">
                  {name}
                </Badge>
              ))}
              {(ids.length > 0 || tunnels.length === 0) && (
                <ClientInboundChips
                  ids={ids}
                  inboundsById={inboundsById}
                  protocolColors={INBOUND_PROTOCOL_COLORS}
                  chipLimit={INBOUND_CHIP_LIMIT}
                />
              )}
            </div>
          );
        },
      },
      {
        title: t('pages.clients.traffic'),
        key: 'traffic',
        width: 300,
        render: (record) => (
          <ClientTrafficCell
            up={record.traffic?.up}
            down={record.traffic?.down}
            total={record.totalGB}
            enabled={record.enable}
            trafficDiff={trafficDiff}
          />
        ),
      },
      {
        title: t('pages.clients.speed'),
        key: 'speed',
        width: SPEED_COLUMN_WIDTH,
        align: 'center',
        render: (record) => {
          const speed = clientSpeed[record.email];
          if (!isActiveSpeed(speed)) return <span className="cell-empty">—</span>;
          return <ClientSpeedTag speed={speed} tableCell />;
        },
      },
      {
        title: t('pages.clients.remaining'),
        key: 'remaining',
        width: 130,
        render: (record) => (
          <Badge variant={remainingColor(record)}>{remainingLabel(record)}</Badge>
        ),
      },
      {
        title: t('pages.clients.duration'),
        key: 'expiryTime',
        width: 130,
        render: (record) => (
          <Tooltip content={expiryLabel(record)}>
            <Badge variant={expiryColor(record)}>
              {record.expiryTime ? expiryRelative(record) : '∞'}
            </Badge>
          </Tooltip>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      t,
      togglingEmail,
      clientBucket,
      isOnline,
      inboundsById,
      tunnelAccess,
      filters,
      allGroups,
      datepicker,
      trafficDiff,
      clientSpeed,
    ],
  );

  const [hiddenColumns, setHiddenColumns] = useHiddenClientColumns();

  const columnOptions = useMemo(() => clientColumnOptions(baseColumns), [baseColumns]);
  const columns = useMemo(
    () => hideClientColumns(baseColumns, hiddenColumns),
    [baseColumns, hiddenColumns],
  );

  const rowClassName = useCallback(
    (record: ClientRecord) => {
      const bucket = clientBucket(record);
      if (bucket === 'depleted') return 'client-row-depleted';
      if (bucket === 'expiring') return 'client-row-expiring';
      return '';
    },
    [clientBucket],
  );

  function toggleSelect(email: string, checked: boolean) {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (checked) next.add(email);
      else next.delete(email);
      return Array.from(next);
    });
  }

  function selectAll(checked: boolean) {
    setSelectedRowKeys(checked ? filteredClients.map((c) => c.email) : []);
  }

  const allSelected =
    filteredClients.length > 0 && selectedRowKeys.length === filteredClients.length;
  const someSelected =
    selectedRowKeys.length > 0 && selectedRowKeys.length < filteredClients.length;

  const isOnlyBucket = (bucket: string) =>
    filters.buckets.length === 1 && filters.buckets[0] === bucket;

  // Clicking the card that is already the sole status filter clears it again.
  function selectBucket(bucket: string | null) {
    const buckets = bucket && !isOnlyBucket(bucket) ? [bucket] : [];
    setFilters({ ...filters, buckets });
  }

  const period = (from: string, to: string) => `${from} → ${to}`;
  const dateOr = (ms?: number) => (ms ? IntlUtil.formatDate(ms, datepicker) : '…');
  const yesNo = (value: string) =>
    value === 'yes' ? t('pages.clients.has') : t('pages.clients.hasNot');

  const filterChips: { key: string; label: string; remove: () => void }[] = [
    ...filters.buckets.map((b) => ({
      key: `b-${b}`,
      label: bucketChipLabel(b, t),
      remove: () => setFilters({ ...filters, buckets: filters.buckets.filter((x) => x !== b) }),
    })),
    ...filters.protocols.map((p) => ({
      key: `p-${p}`,
      label: p,
      remove: () => setFilters({ ...filters, protocols: filters.protocols.filter((x) => x !== p) }),
    })),
    ...filters.inboundIds.map((id) => ({
      key: `i-${id}`,
      label: inboundLabel(id),
      remove: () =>
        setFilters({ ...filters, inboundIds: filters.inboundIds.filter((x) => x !== id) }),
    })),
    ...filters.groups.map((g) => ({
      key: `g-${g}`,
      label: `${t('pages.clients.group')}: ${g}`,
      remove: () => setFilters({ ...filters, groups: filters.groups.filter((x) => x !== g) }),
    })),
  ];
  if (filters.expiryFrom || filters.expiryTo) {
    filterChips.push({
      key: 'expiry',
      label: `${t('pages.clients.expiryTime')}: ${period(dateOr(filters.expiryFrom), dateOr(filters.expiryTo))}`,
      remove: () => setFilters({ ...filters, expiryFrom: undefined, expiryTo: undefined }),
    });
  }
  if (filters.usageFromGB || filters.usageToGB) {
    filterChips.push({
      key: 'usage',
      label: `${t('pages.clients.traffic')}: ${filters.usageFromGB ?? 0}${filters.usageToGB ? `–${filters.usageToGB}` : '+'} GB`,
      remove: () => setFilters({ ...filters, usageFromGB: undefined, usageToGB: undefined }),
    });
  }
  if (filters.autoRenew) {
    filterChips.push({
      key: 'renew',
      label: `${t('pages.clients.renew')}: ${filters.autoRenew === 'on' ? t('enabled') : t('disabled')}`,
      remove: () => setFilters({ ...filters, autoRenew: '' }),
    });
  }
  if (filters.hasTgId) {
    filterChips.push({
      key: 'tg',
      label: `${t('pages.clients.telegramId')}: ${yesNo(filters.hasTgId)}`,
      remove: () => setFilters({ ...filters, hasTgId: '' }),
    });
  }
  if (filters.hasComment) {
    filterChips.push({
      key: 'comment',
      label: `${t('pages.clients.comment')}: ${yesNo(filters.hasComment)}`,
      remove: () => setFilters({ ...filters, hasComment: '' }),
    });
  }

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      {modalContextHolder}
      <Layout className={pageClass}>
        <AppSidebar />

        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Spin
              aria-live="off"
              spinning={!fetched || !hostsFetched}
              delay={200}
              description={t('loading')}
              size="large"
            >
              {!fetched || !hostsFetched ? (
                <div className="loading-spacer" />
              ) : fetchError || hostsError ? (
                <Result
                  status="error"
                  title={t('somethingWentWrong')}
                  subTitle={fetchError || hostsError}
                  extra={
                    <Button loading={refreshing} onClick={onRefreshClick}>
                      {t('refresh')}
                    </Button>
                  }
                />
              ) : (
                <div className="tw:flex tw:flex-col tw:gap-4">
                  <div className="tw:grid tw:grid-cols-2 tw:gap-3 tw:sm:grid-cols-3 tw:xl:grid-cols-6">
                    <SummaryStat
                      title={t('clients')}
                      value={summary.total}
                      onSelect={() => selectBucket(null)}
                    />
                    <SummaryStat
                      title={t('online')}
                      value={summary.onlineCount}
                      emails={summary.online}
                      dot="dot-blue"
                      selected={isOnlyBucket('online')}
                      onSelect={() => selectBucket('online')}
                    />
                    <SummaryStat
                      title={t('depleted')}
                      value={summary.depletedCount}
                      emails={summary.depleted}
                      dot="dot-red"
                      selected={isOnlyBucket('depleted')}
                      onSelect={() => selectBucket('depleted')}
                    />
                    <SummaryStat
                      title={t('depletingSoon')}
                      value={summary.expiringCount}
                      emails={summary.expiring}
                      dot="dot-orange"
                      selected={isOnlyBucket('expiring')}
                      onSelect={() => selectBucket('expiring')}
                    />
                    <SummaryStat
                      title={t('disabled')}
                      value={summary.deactiveCount}
                      emails={summary.deactive}
                      dot="dot-gray"
                      selected={isOnlyBucket('deactive')}
                      onSelect={() => selectBucket('deactive')}
                    />
                    <SummaryStat
                      title={t('subscription.active')}
                      value={summary.active}
                      dot="dot-green"
                      selected={isOnlyBucket('active')}
                      onSelect={() => selectBucket('active')}
                    />
                  </div>

                  <Card>
                    <div className="clients-toolbar">
                      <SearchInput
                        value={searchKey}
                        onValueChange={setSearchKey}
                        placeholder={t('pages.clients.searchPlaceholder')}
                        aria-label={t('search')}
                        clearLabel={t('clear')}
                        className="clients-search"
                      />
                      <Button
                        variant={activeCount > 0 ? 'secondary' : 'outline'}
                        size={isMobile ? 'icon' : 'default'}
                        onClick={() => setFilterDrawerOpen(true)}
                        aria-label={t('filter')}
                        className="tw:relative"
                      >
                        <ListFilter aria-hidden />
                        {!isMobile && t('filter')}
                        {activeCount > 0 && (
                          <span
                            data-slot="filter-count"
                            className="tw:inline-flex tw:h-4 tw:min-w-4 tw:items-center tw:justify-center tw:rounded-full tw:bg-primary tw:px-1 tw:text-[11px] tw:text-primary-foreground"
                          >
                            {activeCount}
                          </span>
                        )}
                      </Button>
                      {!isMobile && (
                        <ClientColumnPicker
                          options={columnOptions}
                          hidden={hiddenColumns}
                          onChange={setHiddenColumns}
                        />
                      )}
                      <Select
                        value={sortValueFor(sortColumn, sortOrder)}
                        aria-label={t('sort')}
                        className={isMobile ? 'tw:min-w-0 tw:flex-1' : 'tw:w-48'}
                        onValueChange={(value) => {
                          const opt = SORT_OPTIONS.find((o) => o.value === value);
                          setSortColumn(opt?.column ?? null);
                          setSortOrder(opt?.order ?? null);
                        }}
                        options={SORT_OPTIONS.map((o) => ({
                          value: o.value,
                          label: t(o.labelKey),
                        }))}
                      />

                      <div className="clients-actions">
                        {selectedRowKeys.length > 0 && (
                          <>
                            <Badge
                              variant="default"
                              className="tw:py-1"
                              onRemove={() => setSelectedRowKeys([])}
                              removeLabel={t('clear')}
                            >
                              {t('pages.clients.selectedCount', { count: selectedRowKeys.length })}
                            </Badge>
                            <Button
                              variant="outline-destructive"
                              size={isMobile ? 'icon' : 'default'}
                              onClick={onBulkDelete}
                              aria-label={t('delete')}
                            >
                              <Trash2 aria-hidden />
                              {!isMobile && t('delete')}
                            </Button>
                          </>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="icon" aria-label={t('more')}>
                              <EllipsisVertical aria-hidden />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            {selectedRowKeys.length > 0 ? (
                              <>
                                <DropdownMenuItem onSelect={() => setBulkAttachOpen(true)}>
                                  <UserPlus aria-hidden />
                                  {t('pages.clients.attach')}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  destructive
                                  onSelect={() => setBulkDetachOpen(true)}
                                >
                                  <UserMinus aria-hidden />
                                  {t('pages.clients.detach')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setBulkGroupOpen(true)}>
                                  <TagIcon aria-hidden />
                                  {t('pages.clients.addToGroup')}
                                </DropdownMenuItem>
                                <DropdownMenuItem destructive onSelect={onBulkUngroup}>
                                  <Unlink aria-hidden />
                                  {t('pages.clients.ungroup')}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={() => onBulkSetEnable(true)}>
                                  <CircleCheck aria-hidden />
                                  {t('pages.clients.enable')}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  destructive
                                  onSelect={() => onBulkSetEnable(false)}
                                >
                                  <Ban aria-hidden />
                                  {t('pages.clients.disable')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setBulkAdjustOpen(true)}>
                                  <Clock aria-hidden />
                                  {t('pages.clients.adjust')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setSubLinksOpen(true)}>
                                  <Link2 aria-hidden />
                                  {t('pages.clients.subLinks')}
                                </DropdownMenuItem>
                              </>
                            ) : (
                              <>
                                <DropdownMenuItem onSelect={() => setBulkAddOpen(true)}>
                                  <UserPlus aria-hidden />
                                  {t('pages.clients.bulk')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={onExportClients}>
                                  <Download aria-hidden />
                                  {t('pages.clients.exportClients')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={onImportClients}>
                                  <Upload aria-hidden />
                                  {t('pages.clients.importClients')}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={onResetAllTraffics}>
                                  <RotateCcw aria-hidden />
                                  {t('pages.clients.resetAllTraffics')}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem destructive onSelect={onDelDepleted}>
                                  <Trash2 aria-hidden />
                                  {t('pages.clients.delDepleted')}
                                </DropdownMenuItem>
                                <DropdownMenuItem destructive onSelect={onDeleteOrphans}>
                                  <Unlink aria-hidden />
                                  {t('pages.clients.delOrphans')}
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {selectedRowKeys.length === 0 && (
                          <Button
                            size={isMobile ? 'icon' : 'default'}
                            onClick={onAdd}
                            aria-label={t('pages.clients.addClients')}
                          >
                            <Plus aria-hidden />
                            {!isMobile && t('pages.clients.addClients')}
                          </Button>
                        )}
                      </div>
                    </div>

                    {(activeCount > 0 || debouncedSearch.trim().length > 0) && (
                      <div className="filter-chips">
                        {filterChips.map((chip) => (
                          <Badge
                            key={chip.key}
                            onRemove={chip.remove}
                            removeLabel={t('removeItem', { item: chip.label })}
                          >
                            <bdi>{chip.label}</bdi>
                          </Badge>
                        ))}
                        {activeCount > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setFilters(emptyFilters())}
                          >
                            {t('pages.clients.clearAllFilters')}
                          </Button>
                        )}
                        <span className="filter-count">
                          {t('pages.clients.showingCount', { shown: filtered, total })}
                        </span>
                      </div>
                    )}

                    {!isMobile ? (
                      <DataTable
                        columns={columns}
                        rows={sortedClients}
                        rowKey={(row) => row.email}
                        loading={transitioning}
                        selected={selectedRowKeys}
                        onSelectedChange={setSelectedRowKeys}
                        rowClassName={rowClassName}
                      />
                    ) : (
                      <div className="client-cards" aria-busy={transitioning}>
                        {filteredClients.length > 0 ? (
                          <label className="card-bulk-bar">
                            <Checkbox
                              checked={allSelected || (someSelected && 'indeterminate')}
                              onCheckedChange={(on) => selectAll(on === true)}
                            />
                            {t('pages.clients.selectAll')}
                          </label>
                        ) : (
                          <div className="card-empty">
                            <Users aria-hidden size={28} />
                            <div>{t('noData')}</div>
                          </div>
                        )}
                        {filteredClients.map((row) => {
                          const bucket = clientBucket(row);
                          const selected = selectedRowKeys.includes(row.email);
                          const speed = clientSpeed[row.email];
                          return (
                            <div
                              key={row.email}
                              className={cn(
                                'client-card',
                                selected && 'is-selected',
                                (bucket === 'depleted' || bucket === 'expiring') && `is-${bucket}`,
                              )}
                            >
                              <div className="card-head">
                                <Checkbox
                                  aria-label={row.email}
                                  checked={selected}
                                  onCheckedChange={(on) => toggleSelect(row.email, on === true)}
                                />
                                {row.enable && bucket !== 'depleted' && isOnline(row.email) ? (
                                  <span className="online-dot" style={{ marginInlineEnd: 0 }} />
                                ) : (
                                  <span className={`dot ${bucketDot(bucket)}`} />
                                )}
                                <span className="tag-name">{row.email}</span>
                                {bucket === 'depleted' && (
                                  <Badge variant="destructive">{t('depleted')}</Badge>
                                )}
                                {bucket === 'expiring' && (
                                  <Badge variant="warning">{t('depletingSoon')}</Badge>
                                )}
                                <div className="card-actions">
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t('pages.clients.clientInfo')}
                                    onClick={() => onShowInfo(row.email)}
                                  >
                                    <Info aria-hidden />
                                  </Button>
                                  <Switch
                                    checked={!!row.enable}
                                    disabled={togglingEmail === row.email}
                                    aria-label={`${t('pages.clients.enabled')} ${row.email}`}
                                    onCheckedChange={(next) => onToggleEnable(row, next)}
                                  />
                                  <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                      <Button variant="ghost" size="icon-sm" aria-label={t('more')}>
                                        <EllipsisVertical aria-hidden />
                                      </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent>
                                      <DropdownMenuItem onSelect={() => onShowQr(row.email)}>
                                        <QrCode aria-hidden />
                                        {t('pages.clients.qrCode')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onSelect={() => onResetTraffic(row.email)}>
                                        <RotateCcw aria-hidden />
                                        {t('pages.inbounds.resetTraffic')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onSelect={() => onEdit(row.email)}>
                                        <Pencil aria-hidden />
                                        {t('edit')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        destructive
                                        onSelect={() => onDelete(row.email)}
                                      >
                                        <Trash2 aria-hidden />
                                        {t('delete')}
                                      </DropdownMenuItem>
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </div>
                              </div>
                              <ClientCardComment comment={row.comment} />
                              <ClientTrafficCell
                                compact
                                up={row.traffic?.up}
                                down={row.traffic?.down}
                                total={row.totalGB}
                                enabled={row.enable}
                                trafficDiff={trafficDiff}
                              />
                              {isActiveSpeed(speed) && (
                                <div className="client-card-speed">
                                  <ClientSpeedTag speed={speed} />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <Pager
                      className="tw:p-3"
                      page={currentPage}
                      pageSize={tablePageSize}
                      total={filtered}
                      sizes={PAGE_SIZES}
                      onChange={onPageChange}
                    />
                  </Card>
                </div>
              )}
            </Spin>
          </Layout.Content>
        </Layout>

        <LazyMount when={formOpen}>
          <ClientFormModal
            open={formOpen}
            mode={formMode}
            client={editingClient}
            attachedIds={editingAttachedIds}
            attachedExternalLinks={editingExternalLinks}
            tunnelAllowedIPs={editingTunnelAllowedIPs}
            inbounds={inbounds}
            tgBotEnable={tgBotEnable}
            groups={allGroups}
            save={onSave}
            resetTraffic={resetTraffic}
            onOpenChange={setFormOpen}
          />
        </LazyMount>
        <LazyMount when={infoOpen}>
          <ClientInfoModal
            open={infoOpen}
            client={infoClient}
            inboundsById={inboundsById}
            tunnelAllowedIPs={viewingTunnelAllowedIPs}
            isOnline={infoClient ? isOnline(infoClient.email) : false}
            subSettings={subSettings}
            hosts={hosts}
            onOpenChange={setInfoOpen}
          />
        </LazyMount>
        <LazyMount when={qrOpen}>
          <ClientQrModal
            open={qrOpen}
            client={qrClient}
            inboundsById={inboundsById}
            tunnelAllowedIPs={viewingTunnelAllowedIPs}
            subSettings={subSettings}
            hosts={hosts}
            onOpenChange={setQrOpen}
          />
        </LazyMount>
        <LazyMount when={bulkAddOpen}>
          <ClientBulkAddModal
            open={bulkAddOpen}
            inbounds={inbounds}
            groups={allGroups}
            onOpenChange={setBulkAddOpen}
            onSaved={() => setBulkAddOpen(false)}
          />
        </LazyMount>
        <LazyMount when={bulkAdjustOpen}>
          <ClientBulkAdjustModal
            open={bulkAdjustOpen}
            count={selectedRowKeys.length}
            onOpenChange={setBulkAdjustOpen}
            onSubmit={async (addDays, addBytes, flow, limitHwid, adTag, externalLinks) => {
              const msg = await bulkAdjust(
                [...selectedRowKeys],
                addDays,
                addBytes,
                flow,
                limitHwid,
                adTag,
                externalLinks,
              );
              if (msg?.success) {
                setSelectedRowKeys([]);
                return msg.obj ?? { adjusted: 0 };
              }
              return null;
            }}
          />
        </LazyMount>
        <LazyMount when={subLinksOpen}>
          <SubLinksModal
            open={subLinksOpen}
            emails={selectedRowKeys}
            clients={clients}
            subSettings={subSettings}
            onOpenChange={setSubLinksOpen}
          />
        </LazyMount>
        <LazyMount when={bulkGroupOpen}>
          <BulkAddToGroupModal
            open={bulkGroupOpen}
            count={selectedRowKeys.length}
            groups={allGroups}
            onOpenChange={setBulkGroupOpen}
            onSubmit={async (group) => {
              const msg = await bulkAddToGroup([...selectedRowKeys], group);
              if (msg?.success) {
                setSelectedRowKeys([]);
                return (msg.obj as { affected?: number } | undefined) ?? { affected: 0 };
              }
              return null;
            }}
          />
        </LazyMount>
        <LazyMount when={bulkAttachOpen}>
          <BulkAttachInboundsModal
            open={bulkAttachOpen}
            count={selectedRowKeys.length}
            inbounds={inbounds}
            onOpenChange={setBulkAttachOpen}
            onSubmit={async (inboundIds) => {
              const msg = await bulkAttach([...selectedRowKeys], inboundIds);
              if (msg?.success) {
                setSelectedRowKeys([]);
                return msg.obj ?? { attached: [], skipped: [], errors: [] };
              }
              return null;
            }}
          />
        </LazyMount>
        <LazyMount when={bulkDetachOpen}>
          <BulkDetachInboundsModal
            open={bulkDetachOpen}
            count={selectedRowKeys.length}
            inbounds={inbounds}
            onOpenChange={setBulkDetachOpen}
            onSubmit={async (inboundIds) => {
              const msg = await bulkDetach([...selectedRowKeys], inboundIds);
              if (msg?.success) {
                setSelectedRowKeys([]);
                return msg.obj ?? { detached: [], skipped: [], errors: [] };
              }
              return null;
            }}
          />
        </LazyMount>
        <LazyMount when={filterDrawerOpen}>
          <FilterDrawer
            open={filterDrawerOpen}
            onOpenChange={setFilterDrawerOpen}
            filters={filters}
            onChange={setFilters}
            inbounds={inbounds}
            protocols={protocolOptions}
            groups={groupOptions}
            nodes={nodes}
          />
        </LazyMount>
        <LazyMount when={textOpen}>
          <TextModal
            open={textOpen}
            onClose={() => setTextOpen(false)}
            title={textTitle}
            content={textContent}
            fileName={textFileName}
            json
          />
        </LazyMount>
        <LazyMount when={promptOpen}>
          <PromptModal
            open={promptOpen}
            onClose={() => setPromptOpen(false)}
            title={promptTitle}
            okText={promptOkText}
            initialValue={promptInitial}
            loading={promptLoading}
            json
            onConfirm={onPromptConfirm}
          />
        </LazyMount>
      </Layout>
    </ConfigProvider>
  );
}

function bucketChipLabel(b: string, t: (k: string) => string): string {
  switch (b) {
    case 'active':
      return t('subscription.active');
    case 'expiring':
      return t('depletingSoon');
    case 'depleted':
      return t('depleted');
    case 'deactive':
      return t('disabled');
    case 'online':
      return t('online');
    default:
      return b;
  }
}
