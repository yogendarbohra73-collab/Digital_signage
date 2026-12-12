import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Maximize2, Minimize2, RefreshCw, Tv, Wifi, WifiOff, X } from 'lucide-react';
import type { PlaybackEventPayload, TvManifest } from '../types/signage';
import { api, ApiError } from '../utils/api';
import {
  cacheManifestAtomically,
  clearTvCredentials,
  flushOfflinePlaybackQueue,
  loadCachedManifest,
  loadTvCredentials,
  queueOfflinePlaybackEvent,
  resolveCachedMediaBlobUrl,
  saveTvCredentials,
} from '../utils/offlineCache';
import { DisplayStage } from './DisplayStage';

interface TvDisplayViewProps {
  initialCode?: string | null;
  onExitToAdmin: () => void;
}

export function TvDisplayView({ initialCode, onExitToAdmin }: TvDisplayViewProps) {
  const [pairingCode, setPairingCode] = useState(initialCode?.toUpperCase() || '');
  const [deviceToken, setDeviceToken] = useState<string | null>(null);
  const [manifest, setManifest] = useState<TvManifest | null>(null);
  const [resolvedUrlMap, setResolvedUrlMap] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [wsConnected, setWsConnected] = useState(false);
  const [cachedCount, setCachedCount] = useState(0);
  const [showOperatorOverlay, setShowOperatorOverlay] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const playingAdsRef = useRef<string[]>([]);
  const blobUrlsRef = useRef<string[]>([]);

  const hydrateOfflineUrls = useCallback(async (nextManifest: TvManifest) => {
    const result = await cacheManifestAtomically(nextManifest);
    setCachedCount(result.cachedCount);

    // Resolve cached blob URLs so offline playback works seamlessly
    const newMap = new Map<string, string>();
    const createdBlobs: string[] = [];
    for (const url of result.cachedUrls) {
      const blobUrl = await resolveCachedMediaBlobUrl(url);
      if (blobUrl) {
        newMap.set(url, blobUrl);
        createdBlobs.push(blobUrl);
      }
    }

    // Revoke previous blob URLs after swapping
    const oldBlobs = blobUrlsRef.current;
    blobUrlsRef.current = createdBlobs;
    setResolvedUrlMap(newMap);
    window.setTimeout(() => {
      oldBlobs.forEach((b) => URL.revokeObjectURL(b));
    }, 2000);
  }, []);

  const syncFromServer = useCallback(
    async (token: string) => {
      try {
        const res = await api.getTvManifest(token);
        setManifest(res.manifest);
        await hydrateOfflineUrls(res.manifest);
        // Acknowledge sync back to server so Admin Dashboard confirms synchronization
        const adIds = res.manifest.advertisements.map((a) => a.id);
        await api.ackTvSync(token, adIds).catch(() => {});
        // Flush any queued offline ad playback logs
        await flushOfflinePlaybackQueue(token);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          await clearTvCredentials();
          setDeviceToken(null);
          setManifest(null);
          setPairingError('This TV pairing was revoked. Enter the current pairing code to reconnect.');
        }
        // On network errors, stay on cached manifest seamlessly!
      }
    },
    [hydrateOfflineUrls]
  );

  // Boot: restore paired credentials + offline manifest, or auto-pair from URL ?code=
  useEffect(() => {
    let active = true;
    async function init() {
      try {
        if (initialCode && initialCode.trim().length >= 4) {
          const code = initialCode.trim().toUpperCase();
          const res = await api.pairTv(code);
          if (!active) return;
          await saveTvCredentials({
            deviceId: res.deviceId,
            deviceToken: res.deviceToken,
            pairingCode: code,
          });
          setDeviceToken(res.deviceToken);
          setManifest(res.manifest);
          await hydrateOfflineUrls(res.manifest);
          await api
            .ackTvSync(
              res.deviceToken,
              res.manifest.advertisements.map((a) => a.id)
            )
            .catch(() => {});
          setLoading(false);
          return;
        }

        const creds = await loadTvCredentials();
        const cached = await loadCachedManifest();
        if (!active) return;

        if (cached) {
          setManifest(cached);
          await hydrateOfflineUrls(cached);
        }
        if (creds) {
          setDeviceToken(creds.deviceToken);
          setPairingCode(creds.pairingCode);
          if (navigator.onLine) {
            await syncFromServer(creds.deviceToken);
          }
        }
      } catch (err) {
        if (active && err instanceof ApiError) {
          setPairingError(err.message);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    init();
    return () => {
      active = false;
    };
  }, [initialCode, hydrateOfflineUrls, syncFromServer]);

  // Network online/offline listeners + auto-resync when connection returns
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (deviceToken) {
        syncFromServer(deviceToken);
      }
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [deviceToken, syncFromServer]);

  // Real-time WebSocket connection for instant remote updates from Admin Dashboard
  useEffect(() => {
    if (!deviceToken) return;

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let heartbeatTimer: number | null = null;

    function connect() {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        ws.send(JSON.stringify({ type: 'auth', role: 'tv', token: deviceToken! }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { type?: string };
          if (msg.type === 'connected') {
            setWsConnected(true);
            syncFromServer(deviceToken!);
          } else if (msg.type === 'manifest:update') {
            syncFromServer(deviceToken!);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    heartbeatTimer = window.setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'tv:heartbeat',
            playingAdIds: playingAdsRef.current,
          })
        );
      }
    }, 10000);

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      wsRef.current?.close();
    };
  }, [deviceToken, syncFromServer]);

  // Keyboard shortcut to safely open TV exit/operator controls (Ctrl+Shift+E or Shift+Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'e') ||
        (e.shiftKey && e.key === 'Escape')
      ) {
        e.preventDefault();
        setShowOperatorOverlay((prev) => !prev);
      }
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPairingError(null);
    const code = pairingCode.trim().toUpperCase();
    if (!code) {
      setPairingError('Enter the 6-character pairing code shown in the Admin Dashboard.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.pairTv(code);
      await saveTvCredentials({
        deviceId: res.deviceId,
        deviceToken: res.deviceToken,
        pairingCode: code,
      });
      setDeviceToken(res.deviceToken);
      setManifest(res.manifest);
      await hydrateOfflineUrls(res.manifest);
      await api
        .ackTvSync(
          res.deviceToken,
          res.manifest.advertisements.map((a) => a.id)
        )
        .catch(() => {});
    } catch (err) {
      setPairingError(err instanceof ApiError ? err.message : 'Pairing failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdPlaybackComplete = useCallback(
    async (event: PlaybackEventPayload) => {
      if (!deviceToken) return;
      if (!navigator.onLine) {
        await queueOfflinePlaybackEvent(event);
        return;
      }
      try {
        await api.logTvPlaybackEvents(deviceToken, [event]);
      } catch {
        await queueOfflinePlaybackEvent(event);
      }
    },
    [deviceToken]
  );

  const handlePlayingAdsChange = useCallback((adIds: string[]) => {
    playingAdsRef.current = adIds;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'tv:heartbeat',
          playingAdIds: adIds,
        })
      );
    }
  }, []);

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // fullscreen blocked in sandboxed iframe
    }
  }

  async function handleUnpair() {
    await clearTvCredentials();
    wsRef.current?.close();
    setDeviceToken(null);
    setManifest(null);
    setShowOperatorOverlay(false);
  }

  if (loading) {
    return (
      <div className="w-screen h-screen bg-black text-white flex items-center justify-center">
        <p className="font-display text-sm text-slate-300">Connecting TV display...</p>
      </div>
    );
  }

  // Device Pairing Screen when TV is not paired yet
  if (!manifest) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center">
              <Tv className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white">TV Display Mode</h1>
              <p className="text-xs text-slate-400">Pair this screen with ScreenCraft Admin</p>
            </div>
          </div>

          {pairingError && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-950/60 px-3.5 py-2.5 text-xs text-red-200"
            >
              {pairingError}
            </div>
          )}

          <form onSubmit={handlePairSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="tv-pairing-code"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Device Pairing Code
              </label>
              <input
                id="tv-pairing-code"
                type="text"
                autoComplete="off"
                placeholder="Enter 6-character code"
                value={pairingCode}
                onChange={(e) => setPairingCode(e.target.value.toUpperCase())}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-lg tracking-[0.2em] uppercase text-white placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
              />
              <p className="text-[11px] text-slate-400 mt-1.5">
                Find the 6-character pairing code under Connected Displays in the Admin Dashboard.
              </p>
            </div>

            <button
              type="submit"
              className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
            >
              Pair & Start Continuous Playback
            </button>
          </form>

          <div className="pt-4 border-t border-slate-800 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={onExitToAdmin}
              className="inline-flex items-center gap-1.5 text-slate-400 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Admin Login</span>
            </button>
            <span className="text-slate-500 font-mono">Exit key: Ctrl+Shift+E</span>
          </div>
        </div>
      </div>
    );
  }

  // Borderless, Continuous TV Display Mode
  return (
    <div
      data-testid="tv-display-root"
      className="fixed inset-0 w-screen h-screen bg-black overflow-hidden select-none"
    >
      <DisplayStage
        manifest={manifest}
        mode="tv"
        resolvedUrlMap={resolvedUrlMap}
        onAdPlaybackComplete={handleAdPlaybackComplete}
        onPlayingAdsChange={handlePlayingAdsChange}
      />

      {/* Transparent click shield prevents accidental taps/clicks from interrupting TV playback */}
      <div
        aria-hidden="true"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={() => setShowOperatorOverlay(true)}
        className="fixed inset-0 z-30 bg-transparent"
      />

      {/* Discreet Operator Overlay (Revealed ONLY via Ctrl+Shift+E, Shift+Esc, or Double-Click) */}
      {showOperatorOverlay && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="TV Display Controls"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-6"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 text-white p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-display text-lg font-bold">{manifest.device.name}</h2>
                <p className="text-xs text-slate-400 mt-0.5">{manifest.device.location}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowOperatorOverlay(false)}
                aria-label="Close TV overlay"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs border-y border-slate-800 py-3">
              <div className="flex items-center gap-2">
                {isOnline && wsConnected ? (
                  <Wifi className="w-4 h-4 text-emerald-400" />
                ) : (
                  <WifiOff className="w-4 h-4 text-amber-400" />
                )}
                <span>
                  {isOnline
                    ? wsConnected
                      ? 'Live Sync Active'
                      : 'Reconnecting...'
                    : 'Offline Cache Mode'}
                </span>
              </div>
              <div className="font-mono tabular-nums text-slate-300 text-right">
                {cachedCount} media cached
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={toggleFullscreen}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold cursor-pointer"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Exit Fullscreen</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Enter Fullscreen</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => deviceToken && syncFromServer(deviceToken)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Now</span>
              </button>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={handleUnpair}
                className="text-xs text-red-400 hover:text-red-300 cursor-pointer"
              >
                Unpair Display
              </button>
              <button
                type="button"
                onClick={onExitToAdmin}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Exit TV Display Mode</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
