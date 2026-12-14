import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { keys } from '@/api/queryKeys';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import { useWebSocket } from '@/hooks/useWebSocket';
import { fetchOutboundsTraffic, fetchXrayConfig } from '@/hooks/useXraySetting';
import { fetchSlimInbounds } from '@/pages/inbounds/useInbounds';

import { appendLog, applyRates, buildTopology, clientTags } from './topology';
import type { ClientTags, LogRow, MapInbound, MapOutbound, Rates, TrafficEvent } from './topology';

const NO_RATES: Rates = { local: {}, outbound: {}, node: {} };

export function useTrafficMap(search: string, paused: boolean) {
  const inboundsQuery = useQuery({
    queryKey: keys.inbounds.slim(),
    queryFn: fetchSlimInbounds,
    staleTime: Infinity,
  });
  const configQuery = useQuery({
    queryKey: keys.xray.config(),
    queryFn: fetchXrayConfig,
    staleTime: Infinity,
  });
  const totalsQuery = useQuery({
    queryKey: keys.xray.outboundsTraffic(),
    queryFn: fetchOutboundsTraffic,
    staleTime: Infinity,
  });
  const { nodes } = useNodesQuery();

  const [rates, setRates] = useState<Rates>(NO_RATES);
  const [log, setLog] = useState<LogRow[]>([]);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  const tagsRef = useRef<ClientTags>(new Map());
  useEffect(() => {
    tagsRef.current = clientTags((inboundsQuery.data ?? []) as MapInbound[]);
  }, [inboundsQuery.data]);

  const onTraffic = useCallback((payload: unknown) => {
    if (pausedRef.current || !payload || typeof payload !== 'object') return;
    const event = payload as TrafficEvent;
    const now = Date.now();
    setRates((prev) => applyRates(prev, event));
    setLog((prev) => appendLog(prev, event, now, tagsRef.current));
  }, []);
  useWebSocket({ traffic: onTraffic });
  const clearLog = useCallback(() => setLog([]), []);

  const config = configQuery.data;
  const topology = useMemo(
    () =>
      buildTopology({
        inbounds: (inboundsQuery.data ?? []) as MapInbound[],
        outbounds: [
          ...(config?.xraySetting?.outbounds ?? []),
          ...((config?.subscriptionOutbounds ?? []) as MapOutbound[]),
        ],
        outboundTotals: totalsQuery.data ?? [],
        nodes,
        rates,
        search,
      }),
    [inboundsQuery.data, config, totalsQuery.data, nodes, rates, search],
  );

  const system = config?.xraySetting?.policy?.system as Record<string, unknown> | undefined;
  const error = inboundsQuery.error ?? configQuery.error;

  return {
    topology,
    log,
    clearLog,
    fetched: !inboundsQuery.isPending && !configQuery.isPending,
    fetchError: error ? error.message : '',
    refetch: () => Promise.all([inboundsQuery.refetch(), configQuery.refetch()]),
    outboundStatsOff: !!config && !(system?.statsOutboundUplink && system?.statsOutboundDownlink),
  };
}
