import type { NodeRecord } from '@/api/queries/useNodesQuery';
import { TRAFFIC_POLL_INTERVAL_S } from '@/lib/traffic/poll-interval';
import { isOutboundProtocol, OutboundProtocols } from '@/schemas/primitives';
import type { OutboundTrafficRow } from '@/schemas/xray';
import { outboundAddresses } from '@/pages/xray/outbounds/outbounds-tab-helpers';
import type { OutboundRow } from '@/pages/xray/outbounds/outbounds-tab-types';

export const INTERNET = 'internet';
export const COLUMN_LIMIT = 12;
const LOG_LIMIT = 200;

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

export interface LogRow {
  key: string;
  time: number;
  tag: string;
  scope: LogScope;
  up: number;
  down: number;
}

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

export function appendLog(prev: LogRow[], event: TrafficEvent, time: number): LogRow[] {
  const rows: LogRow[] = [];
  const add = (d: TrafficDelta, scope: LogScope) => {
    const up = d.Up || 0;
    const down = d.Down || 0;
    if (up + down <= 0) return;
    rows.push({ key: `${time}:${scope}:${d.Tag}`, time, tag: d.Tag, scope, up, down });
  };
  for (const d of event.traffics ?? []) add(d, d.IsInbound === false ? 'outbound' : 'inbound');
  for (const d of event.nodeTraffics ?? []) add(d, 'node');
  return rows.length > 0 ? [...rows, ...prev].slice(0, LOG_LIMIT) : prev;
}
