import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildWsUrl,
  type ClientSignal,
  getTestIpParam,
  type ServerSignal,
} from '../lib/protocol';

export type SignalingConnectionState = 'connecting' | 'connected' | 'disconnected' | 'banned';

export interface BanNotice {
  expiresAt: number;
  reason: string;
}

interface UseSignalingOptions {
  sessionToken: string | null;
  demoMode?: boolean;
  clientId: string;
  onSignal: (signal: ServerSignal) => void;
}

/**
 * Manages authenticated WebSocket signaling with Cloudflare Durable Object Matchmaker,
 * automatic exponential backoff reconnect, and a 2-tab BroadcastChannel loopback demo
 * exclusively on static GitHub Pages previews when no Worker URL is configured yet.
 */
export function useSignaling({
  sessionToken,
  demoMode = false,
  clientId,
  onSignal,
}: UseSignalingOptions) {
  const [connState, setConnState] = useState<SignalingConnectionState>('connecting');
  const [onlineCount, setOnlineCount] = useState<number>(1);
  const [banNotice, setBanNotice] = useState<BanNotice | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const demoPartnerRef = useRef<string | null>(null);
  const demoQueuedRef = useRef<{ active: boolean; interests: string[] }>({
    active: false,
    interests: [],
  });
  const demoBlockedRef = useRef<Set<string>>(new Set());
  const demoPeersRef = useRef<Set<string>>(new Set([clientId]));
  const onSignalRef = useRef(onSignal);
  onSignalRef.current = onSignal;

  // Real Cloudflare Worker WebSocket lifecycle
  useEffect(() => {
    if (!sessionToken || demoMode) return;

    let unmounted = false;
    let reconnectTimer: number | undefined;
    let pingInterval: number | undefined;
    let attempt = 0;

    const connect = () => {
      if (unmounted) return;
      setConnState('connecting');

      const ws = new WebSocket(buildWsUrl(sessionToken, getTestIpParam()));
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) {
          ws.close();
          return;
        }
        attempt = 0;
        setConnState('connected');
        pingInterval = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        try {
          const msg = JSON.parse(event.data) as ServerSignal;
          if (msg.type === 'welcome') {
            setOnlineCount(msg.onlineCount);
          } else if (msg.type === 'online-count') {
            setOnlineCount(msg.count);
          } else if (msg.type === 'banned') {
            setBanNotice({ expiresAt: msg.expiresAt, reason: msg.reason });
            setConnState('banned');
          }
          onSignalRef.current(msg);
        } catch {
          // Ignore malformed server payload
        }
      };

      ws.onclose = (ev) => {
        if (pingInterval) window.clearInterval(pingInterval);
        if (unmounted) return;
        if (ev.code === 4003) {
          setConnState('banned');
          return;
        }
        setConnState('disconnected');
        const delayMs = Math.min(8000, 800 * Math.pow(1.6, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        // Handled in onclose
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingInterval) window.clearInterval(pingInterval);
      if (wsRef.current) {
        wsRef.current.close(1000, 'Client leaving');
        wsRef.current = null;
      }
    };
  }, [sessionToken, demoMode]);

  // Static GitHub Pages 2-tab BroadcastChannel loopback signaling (only when demoMode === true)
  useEffect(() => {
    if (!demoMode || !sessionToken) return;

    const bc = new BroadcastChannel('hothat_static_preview_v1');
    bcRef.current = bc;
    setConnState('connected');
    demoPeersRef.current.add(clientId);

    const announcePresence = () => {
      bc.postMessage({ kind: 'presence', from: clientId });
    };

    bc.onmessage = (ev) => {
      const data = ev.data as {
        kind: string;
        from: string;
        to?: string;
        interests?: string[];
        matchId?: string;
        commonInterests?: string[];
        payload?: ServerSignal;
      };
      if (!data || data.from === clientId) return;

      if (data.kind === 'presence') {
        if (!demoPeersRef.current.has(data.from)) {
          demoPeersRef.current.add(data.from);
          setOnlineCount(demoPeersRef.current.size);
          bc.postMessage({ kind: 'presence', from: clientId });
        }
        return;
      }

      if (data.kind === 'bye') {
        demoPeersRef.current.delete(data.from);
        setOnlineCount(Math.max(1, demoPeersRef.current.size));
        if (demoPartnerRef.current === data.from) {
          demoPartnerRef.current = null;
          onSignalRef.current({ type: 'partner-left' });
        }
        return;
      }

      if (data.kind === 'seek') {
        if (
          demoQueuedRef.current.active &&
          !demoPartnerRef.current &&
          !demoBlockedRef.current.has(data.from)
        ) {
          // Deterministic tie-breaker so only one tab claims match initiator
          const matchId = crypto.randomUUID();
          const myInterests = demoQueuedRef.current.interests;
          const theirInterests = data.interests || [];
          const commonInterests = myInterests.filter((t) => theirInterests.includes(t));

          demoQueuedRef.current.active = false;
          demoPartnerRef.current = data.from;

          bc.postMessage({
            kind: 'claim',
            from: clientId,
            to: data.from,
            matchId,
            commonInterests,
          });
          onSignalRef.current({
            type: 'matched',
            initiator: true,
            matchId,
            commonInterests,
          });
        }
        return;
      }

      if (data.kind === 'claim' && data.to === clientId) {
        if (!demoPartnerRef.current && !demoBlockedRef.current.has(data.from)) {
          demoQueuedRef.current.active = false;
          demoPartnerRef.current = data.from;
          onSignalRef.current({
            type: 'matched',
            initiator: false,
            matchId: data.matchId || crypto.randomUUID(),
            commonInterests: data.commonInterests || [],
          });
        }
        return;
      }

      if (data.kind === 'direct' && data.to === clientId && data.payload) {
        if (data.payload.type === 'partner-left' && demoPartnerRef.current === data.from) {
          demoPartnerRef.current = null;
        }
        onSignalRef.current(data.payload);
      }
    };

    announcePresence();

    return () => {
      bc.postMessage({ kind: 'bye', from: clientId });
      bc.close();
      bcRef.current = null;
    };
  }, [demoMode, sessionToken, clientId]);

  const sendSignal = useCallback(
    (msg: ClientSignal): boolean => {
      if (demoMode) {
        const bc = bcRef.current;
        if (!bc) return false;

        if (msg.type === 'join' || msg.type === 'next') {
          if (demoPartnerRef.current) {
            bc.postMessage({
              kind: 'direct',
              from: clientId,
              to: demoPartnerRef.current,
              payload: { type: 'partner-left' },
            });
            demoPartnerRef.current = null;
          }
          const interests = msg.interests || [];
          demoQueuedRef.current = { active: true, interests };
          onSignalRef.current({ type: 'queued', interests });
          bc.postMessage({ kind: 'seek', from: clientId, interests });
          return true;
        }

        if (msg.type === 'stop') {
          demoQueuedRef.current.active = false;
          if (demoPartnerRef.current) {
            bc.postMessage({
              kind: 'direct',
              from: clientId,
              to: demoPartnerRef.current,
              payload: { type: 'partner-left' },
            });
            demoPartnerRef.current = null;
          }
          onSignalRef.current({ type: 'stopped' });
          return true;
        }

        if (msg.type === 'block' || msg.type === 'report') {
          if (demoPartnerRef.current) {
            demoBlockedRef.current.add(demoPartnerRef.current);
            bc.postMessage({
              kind: 'direct',
              from: clientId,
              to: demoPartnerRef.current,
              payload: { type: 'partner-left' },
            });
            demoPartnerRef.current = null;
          }
          if (msg.type === 'report') {
            onSignalRef.current({
              type: 'report-ack',
              blockedPartner: true,
              bannedTarget: false,
            });
          } else {
            onSignalRef.current({ type: 'blocked-ack' });
          }
          return true;
        }

        if (
          (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice') &&
          demoPartnerRef.current
        ) {
          bc.postMessage({
            kind: 'direct',
            from: clientId,
            to: demoPartnerRef.current,
            payload: msg,
          });
          return true;
        }
        return false;
      }

      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        return false;
      }
      ws.send(JSON.stringify(msg));
      return true;
    },
    [demoMode, clientId],
  );

  return {
    connState,
    onlineCount,
    banNotice,
    sendSignal,
  };
}
