import { describe, expect, it } from 'vitest';

import {
  applyRates,
  appendLog,
  buildTopology,
  hostOf,
  INTERNET,
  type TopologyInput,
} from '@/pages/traffic-map/topology';

const trojan = (tag: string, address: string, port = 443) => ({
  tag,
  protocol: 'trojan',
  settings: { servers: [{ address, port }] },
});

function input(over: Partial<TopologyInput> = {}): TopologyInput {
  return {
    inbounds: [],
    outbounds: [],
    outboundTotals: [],
    nodes: [],
    rates: { local: {}, outbound: {}, node: {} },
    search: '',
    ...over,
  };
}

describe('hostOf', () => {
  it.each([
    ['1.2.3.4:443', '1.2.3.4'],
    ['DE.Example.com:8443', 'de.example.com'],
    ['[2001:DB8::1]:443', '2001:db8::1'],
    // outboundAddresses joins without brackets, so the last colon is the port.
    ['2001:db8::1:443', '2001:db8::1'],
    ['1.2.3.4:', '1.2.3.4'],
  ])('%s', (address, host) => {
    expect(hostOf(address)).toBe(host);
  });
});

describe('buildTopology', () => {
  it('folds outbounds to one host into one card and sums their rates', () => {
    const { right } = buildTopology(
      input({
        outbounds: [trojan('a', 'de.example.com'), trojan('b', 'DE.example.com', 8443)],
        rates: { local: {}, node: {}, outbound: { a: { up: 1, down: 2 }, b: { up: 3, down: 4 } } },
      }),
    );
    expect(right.items).toHaveLength(1);
    expect(right.items[0]).toMatchObject({
      title: 'de.example.com',
      tags: ['a', 'b'],
      rate: { up: 4, down: 6 },
      tunneled: true,
    });
  });

  it('merges a node into the outbound card that shares its address', () => {
    const { right } = buildTopology(
      input({
        outbounds: [trojan('a', '1.2.3.4')],
        nodes: [{ id: 7, name: 'de-1', address: '1.2.3.4', enable: true, status: 'online' }],
      }),
    );
    expect(right.items).toHaveLength(1);
    expect(right.items[0]).toMatchObject({ tunneled: true, node: { name: 'de-1' } });
  });

  it('keeps node traffic off the link when no outbound reaches the node', () => {
    const { right, outRate } = buildTopology(
      input({
        inbounds: [{ id: 1, protocol: 'vless', tag: 'n-443', nodeId: 7, enable: true }],
        nodes: [{ id: 7, name: 'ir-2', address: '5.6.7.8', enable: true }],
        rates: { local: {}, outbound: {}, node: { 'n-443': { up: 10, down: 20 } } },
      }),
    );
    expect(right.items[0]).toMatchObject({
      title: 'ir-2',
      tunneled: false,
      rate: { up: 0, down: 0 },
      node: { rate: { up: 10, down: 20 } },
    });
    expect(outRate).toEqual({ up: 0, down: 0 });
  });

  it('shows freedom as the internet and drops outbounds that go nowhere', () => {
    const { right, labels } = buildTopology(
      input({
        outbounds: [
          { tag: 'direct', protocol: 'freedom' },
          { tag: 'blocked', protocol: 'blackhole' },
          { tag: 'dns', protocol: 'dns', settings: { address: '1.1.1.1', port: 53 } },
          { tag: '_bl_x', protocol: 'loopback' },
        ],
      }),
    );
    expect(right.items.map((i) => i.title)).toEqual([INTERNET]);
    expect(labels.has('outbound:blocked')).toBe(false);
  });

  it('lists local inbounds and the OpenVPN/L2TP servers, never node or api traffic', () => {
    const rate = { up: 1, down: 1 };
    const { left, inRate } = buildTopology(
      input({
        inbounds: [
          { id: 1, protocol: 'vless', tag: 'in-1', remark: 'Main', enable: true },
          { id: 2, protocol: 'vless', tag: 'n-1', nodeId: 7, enable: true },
          { id: 3, protocol: 'vless', tag: 'off', enable: false },
        ],
        rates: { local: { 'in-1': rate, api: rate, openvpn: rate }, outbound: {}, node: {} },
      }),
    );
    expect(left.items.map((i) => i.title)).toEqual(['Main', 'OpenVPN']);
    expect(inRate).toEqual({ up: 2, down: 2 });
  });

  it('caps a column at 12, active first, while totals and search cover every item', () => {
    const inbounds = Array.from({ length: 15 }, (_, i) => ({
      id: i,
      protocol: 'vless',
      tag: `in-${i}`,
      enable: true,
      up: 100 - i,
      down: 0,
    }));
    const rates = { local: { 'in-14': { up: 5, down: 0 } }, outbound: {}, node: {} };
    const all = buildTopology(input({ inbounds, rates }));
    expect(all.left.items).toHaveLength(12);
    expect(all.left.hidden).toBe(3);
    expect(all.left.items[0].title).toBe('in-14');
    expect(all.left.items[1].title).toBe('in-0');

    const found = buildTopology(input({ inbounds, rates, search: 'IN-13' }));
    expect(found.left.items.map((i) => i.title)).toEqual(['in-13']);
    expect(found.inRate.up).toBe(5);
  });
});

describe('applyRates', () => {
  const start = { local: { a: { up: 9, down: 9 } }, outbound: {}, node: { n: { up: 8, down: 8 } } };

  it('leaves local speeds alone on a node event', () => {
    const next = applyRates(start, { nodeTraffics: [] });
    expect(next.local).toEqual({ a: { up: 9, down: 9 } });
    expect(next.node).toEqual({ n: { up: 0, down: 0 } });
  });

  it('splits a local poll by direction and turns 5s deltas into rates', () => {
    const next = applyRates(start, {
      traffics: [
        { Tag: 'in', IsInbound: true, Up: 50, Down: 100 },
        { Tag: 'out', IsInbound: false, Up: 10, Down: 5 },
      ],
    });
    expect(next.local).toEqual({ a: { up: 0, down: 0 }, in: { up: 10, down: 20 } });
    expect(next.outbound).toEqual({ out: { up: 2, down: 1 } });
    expect(next.node).toBe(start.node);
  });

  it('ignores events that carry no tunnel traffic', () => {
    expect(applyRates(start, { nodeTraffics: null })).toBe(start);
  });
});

describe('appendLog', () => {
  it('puts the newest poll first, skips idle tags and keeps 200 rows', () => {
    const busy = Array.from({ length: 150 }, (_, i) => ({
      Tag: `t${i}`,
      IsInbound: false,
      Up: 1,
      Down: 0,
    }));
    const first = appendLog([], { traffics: busy }, 1000);
    const second = appendLog(
      first,
      { traffics: [...busy, { Tag: 'idle', IsInbound: true, Up: 0, Down: 0 }] },
      6000,
    );
    expect(second).toHaveLength(200);
    expect(second[0]).toMatchObject({ time: 6000, tag: 't0', scope: 'outbound', up: 1 });
    expect(second[150].time).toBe(1000);
    expect(second.some((row) => row.tag === 'idle')).toBe(false);
    expect(new Set(second.map((row) => row.key)).size).toBe(200);
  });
});
