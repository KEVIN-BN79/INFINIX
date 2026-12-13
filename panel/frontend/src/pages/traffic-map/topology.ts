import type { NodeRecord } from '@/api/queries/useNodesQuery';
import { TRAFFIC_POLL_INTERVAL_S } from '@/lib/traffic/poll-interval';
import { isOutboundProtocol, OutboundProtocols } from '@/schemas/primitives';
import type { OutboundTrafficRow } from '@/schemas/xray';
import { outboundAddresses } from '@/pages/xray/outbounds/outbounds-tab-helpers';
import type { OutboundRow } from '@/pages/xray/outbounds/outbounds-tab-types';

export const INTERNET = 'internet';
export const COLUMN_LIMIT = 12;
const LOG_LIMIT = 200;
const ROW_CLIENT_LIMIT = 20;
// Node clients come in an event right after their inbounds; an older row is another poll.
const NODE_EVENT_GAP_MS = 2000;

// OpenVPN and L2TP are not panel inbounds, but their traffic enters Xray under these tags.
const TUNNEL_SERVERS: Record<string, string> = { openvpn: 'OpenVPN', l2tp: 'L2TP' };

export interface Rate {
  up: number;
  down: number;
}

type RateMap = Record<string, Rate>;

export interface Rates {
  local: RateMap;
  outbound: RateMap;
  node: RateMap;
}

export interface TrafficDelta {
  Tag: string;
  IsInbound?: boolean;
  Up: number;
  Down: number;
}

export interface TrafficEvent {
  traffics?: TrafficDelta[] | null;
  nodeTraffics?: TrafficDelta[] | null;
  clientTraffics?: { email: string; up: number; down: number }[] | null;
  clientTrafficSource?: string;
}

export interface MapInbound {
  id: number;
  protocol: string;
  tag?: string;
  remark?: string;
  port?: number;
  enable?: boolean;
  nodeId?: number | null;
  up?: number;
  down?: number;
  clientStats?: { email: string }[] | null;
}

export interface MapOutbound {
  tag?: string;
  protocol?: string;
  settings?: unknown;
}

export interface FlowItem {
  id: string;
  kind: 'inbound' | 'server' | 'internet' | 'node';
  title: string;
  subtitle: string;
  tags: string[];
  rate: Rate;
  total: number;
  // False for a node no outbound reaches: its traffic never crosses this server.
  tunneled: boolean;
  node?: { name: string; status: string; latencyMs: number; rate: Rate };
}

export type LogScope = 'inbound' | 'outbound' | 'node';

export interface LogClient {
  email: string;
  up: number;
  down: number;
  /** Active on several inbounds in this poll: the bytes are the sum over all of them. */
  shared: boolean;
}

export interface LogRow {
  key: string;
  time: number;
  tag: string;
  scope: LogScope;
  up: number;
  down: number;
  /** The busiest clients; `clientCount` counts all of them. */
  clients: LogClient[];
  clientCount: number;
}

/** Lower-cased client email to the `scope:tag` of every inbound it belongs to. */
export type ClientTags = Map<string, string[]>;

export interface TopologyInput {
  inbounds: MapInbound[];
  outbounds: MapOutbound[];
  outboundTotals: OutboundTrafficRow[];
  nodes: NodeRecord[];
  rates: Rates;
  search: string;
}

export interface Column {
  items: FlowItem[];
  hidden: number;
}

export interface Topology {
  left: Column;
  right: Column;
  inRate: Rate;
  outRate: Rate;
  /** `scope:tag` to what the live table shows; a missing key is an internal tag. */
  labels: Map<string, { name: string; target: string }>;
}

const idle = (): Rate => ({ up: 0, down: 0 });

export const rateSum = (rate: Rate) => rate.up + rate.down;

function addRate(into: Rate, rate?: Rate) {
  if (!rate) return;
  into.up += rate.up;
  into.down += rate.down;
}

export function hostOf(address: string): string {
  const bracketed = /^\[([^\]]+)\]/.exec(address);
  const host = bracketed ? bracketed[1] : address.replace(/:\d*$/, '');
  return host.toLowerCase();
}

function finishColumn(all: FlowItem[], search: string): Column {
  const needle = search.trim().toLowerCase();
  const matches = all.filter((item) =>
    [item.title, item.subtitle, item.node?.name ?? '', ...item.tags].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
  const isActive = (item: FlowItem) => Number(rateSum(item.rate) > 0);
  matches.sort((a, b) => isActive(b) - isActive(a) || b.total - a.total);
  return {
    items: matches.slice(0, COLUMN_LIMIT),
    hidden: Math.max(0, matches.length - COLUMN_LIMIT),
  };
}

export function buildTopology(input: TopologyInput): Topology {
  const { inbounds, outbounds, outboundTotals, nodes, rates, search } = input;
  const labels: Topology['labels'] = new Map();
  const inRate = idle();
  const outRate = idle();
  const nodeRates = new Map<number, Rate>();
  const nodeNames = new Map(nodes.map((n) => [n.id, n.name || n.address || String(n.id)]));

  const left: FlowItem[] = [];
  const addInbound = (tag: string, title: string, subtitle: string, total: number) => {
    const rate = rates.local[tag] ?? idle();
    addRate(inRate, rate);
    labels.set(`inbound:${tag}`, { name: title, target: '' });
    left.push({
      id: `in:${tag}`,
      kind: 'inbound',
      title,
      subtitle,
      tags: [tag],
      rate,
      total,
      tunneled: true,
    });
  };

  for (const ib of inbounds) {
    if (!ib.tag) continue;
    const title = ib.remark || ib.tag;
    if (ib.nodeId != null) {
      const sum = nodeRates.get(ib.nodeId) ?? idle();
      addRate(sum, rates.node[ib.tag]);
      nodeRates.set(ib.nodeId, sum);
      labels.set(`node:${ib.tag}`, { name: title, target: nodeNames.get(ib.nodeId) ?? '' });
    } else if (ib.enable) {
      const subtitle = ib.port ? `${ib.protocol} :${ib.port}` : ib.protocol;
      addInbound(ib.tag, title, subtitle, (ib.up ?? 0) + (ib.down ?? 0));
    }
  }
  for (const [tag, name] of Object.entries(TUNNEL_SERVERS)) {
    if (rates.local[tag] && !labels.has(`inbound:${tag}`)) addInbound(tag, name, tag, 0);
  }

  const totals = new Map(outboundTotals.map((row) => [row.tag, row.up + row.down]));
  const servers = new Map<string, FlowItem>();
  for (const ob of outbounds) {
    const tag = ob.tag;
    if (
      !tag ||
      isOutboundProtocol(ob, OutboundProtocols.Blackhole) ||
      isOutboundProtocol(ob, OutboundProtocols.Loopback) ||
      isOutboundProtocol(ob, OutboundProtocols.DNS)
    ) {
      continue;
    }
    const direct = isOutboundProtocol(ob, OutboundProtocols.Freedom);
    const address = direct ? INTERNET : outboundAddresses({ ...ob, key: 0 } as OutboundRow)[0];
    const host = direct ? INTERNET : hostOf(address ?? '') || tag;
    const id = direct ? INTERNET : `srv:${host}`;
    let item = servers.get(id);
    if (!item) {
      item = {
        id,
        kind: direct ? 'internet' : 'server',
        title: host,
        subtitle: ob.protocol ?? '',
        tags: [],
        rate: idle(),
        total: 0,
        tunneled: true,
      };
      servers.set(id, item);
    }
    item.tags.push(tag);
    item.total += totals.get(tag) ?? 0;
    addRate(item.rate, rates.outbound[tag]);
    addRate(outRate, rates.outbound[tag]);
    labels.set(`outbound:${tag}`, { name: tag, target: host });
  }

  for (const n of nodes) {
    // A transitive sub-node hangs off another panel, not this server.
    if (!n.enable || n.transitive) continue;
    const node = {
      name: nodeNames.get(n.id) ?? '',
      status: n.status ?? 'unknown',
      latencyMs: n.latencyMs ?? 0,
      rate: nodeRates.get(n.id) ?? idle(),
    };
    const host = (n.address ?? '').replace(/^\[|\]$/g, '').toLowerCase();
    const server = servers.get(`srv:${host}`);
    if (server && !server.node) {
      server.node = node;
      continue;
    }
    servers.set(`node:${n.id}`, {
      id: `node:${n.id}`,
      kind: 'node',
      title: node.name,
      subtitle: host,
      tags: [],
      rate: idle(),
      total: 0,
      tunneled: false,
      node,
    });
  }

  return {
    left: finishColumn(left, search),
    right: finishColumn([...servers.values()], search),
    inRate,
    outRate,
    labels,
  };
}

// A tag missing from a poll went idle: it drops to zero but keeps its place on the map.
function nextRates(prev: RateMap, deltas: TrafficDelta[]): RateMap {
  const next: RateMap = {};
  for (const tag of Object.keys(prev)) next[tag] = idle();
  for (const d of deltas) {
    next[d.Tag] = {
      up: (d.Up || 0) / TRAFFIC_POLL_INTERVAL_S,
      down: (d.Down || 0) / TRAFFIC_POLL_INTERVAL_S,
    };
  }
  return next;
}

// The local and node polls push separate events, so each replaces only its own scope.
export function applyRates(prev: Rates, event: TrafficEvent): Rates {
  let next = prev;
  if (Array.isArray(event.traffics)) {
    const inbound = event.traffics.filter((d) => d.IsInbound !== false);
    const outbound = event.traffics.filter((d) => d.IsInbound === false);
    next = {
      ...next,
      local: nextRates(prev.local, inbound),
      outbound: nextRates(prev.outbound, outbound),
    };
  }
  if (Array.isArray(event.nodeTraffics)) {
    next = { ...next, node: nextRates(prev.node, event.nodeTraffics) };
  }
  return next;
}

export function clientTags(inbounds: MapInbound[]): ClientTags {
  const tags: ClientTags = new Map();
  for (const ib of inbounds) {
    if (!ib.tag) continue;
    const key = `${ib.nodeId != null ? 'node' : 'inbound'}:${ib.tag}`;
    for (const { email } of ib.clientStats ?? []) {
      const id = email.toLowerCase();
      const list = tags.get(id);
      if (list) list.push(key);
      else tags.set(id, [key]);
    }
  }
  return tags;
}

// Xray counts a client over all its inbounds, so it is matched to those active in this poll.
function withClients(rows: LogRow[], event: TrafficEvent, tags: ClientTags): LogRow[] {
  const byTag = new Map<string, LogClient[]>(rows.map((row) => [`${row.scope}:${row.tag}`, []]));
  for (const { email, up, down } of event.clientTraffics ?? []) {
    if (up + down <= 0) continue;
    const lists = (tags.get(email.toLowerCase()) ?? []).flatMap((key) => {
      const list = byTag.get(key);
      return list ? [list] : [];
    });
    for (const list of lists) list.push({ email, up, down, shared: lists.length > 1 });
  }
  return rows.map((row) => {
    const clients = byTag.get(`${row.scope}:${row.tag}`) ?? [];
    if (clients.length === 0) return row;
    clients.sort((a, b) => rateSum(b) - rateSum(a));
    return { ...row, clients: clients.slice(0, ROW_CLIENT_LIMIT), clientCount: clients.length };
  });
}

export function appendLog(
  prev: LogRow[],
  event: TrafficEvent,
  time: number,
  tags: ClientTags,
): LogRow[] {
  if (event.clientTrafficSource === 'node') {
    const isLatest = (row: LogRow) =>
      row.scope === 'node' && row.clientCount === 0 && time - row.time < NODE_EVENT_GAP_MS;
    const latest = prev.filter(isLatest);
    if (latest.length === 0) return prev;
    const named = new Map(withClients(latest, event, tags).map((row) => [row.key, row]));
    return prev.map((row) => named.get(row.key) ?? row);
  }
  const rows: LogRow[] = [];
  const add = (d: TrafficDelta, scope: LogScope) => {
    const up = d.Up || 0;
    const down = d.Down || 0;
    if (up + down <= 0) return;
    rows.push({
      key: `${time}:${scope}:${d.Tag}`,
      time,
      tag: d.Tag,
      scope,
      up,
      down,
      clients: [],
      clientCount: 0,
    });
  };
  for (const d of event.traffics ?? []) add(d, d.IsInbound === false ? 'outbound' : 'inbound');
  for (const d of event.nodeTraffics ?? []) add(d, 'node');
  if (rows.length === 0) return prev;
  return [...withClients(rows, event, tags), ...prev].slice(0, LOG_LIMIT);
}
