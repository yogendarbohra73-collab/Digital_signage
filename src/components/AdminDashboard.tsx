import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutGrid,
  LogOut,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  SlidersHorizontal,
  Tv,
} from 'lucide-react';
import type {
  AdReportRow,
  Advertisement,
  AuthUser,
  Device,
  TvManifest,
} from '../types/signage';
import { api } from '../utils/api';
import { LAYOUT_PRESETS } from '../utils/signageLogic';
import { AdsManager } from './AdsManager';
import { DisplayStage } from './DisplayStage';
import {
  AnnouncementsSchedulesView,
  DisplaysAccountView,
  LayoutSettingsPanel,
  MediaManagerPanel,
} from './StudioPanels';

type AdminNavTab = 'display' | 'schedules' | 'ads' | 'displays';
type DrawerTab = 'layout' | 'media';

interface AdminDashboardProps {
  token: string;
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => void;
  onLaunchTv: (pairingCode: string) => void;
}

export function AdminDashboard({
  token,
  user,
  onUserUpdated,
  onLogout,
  onLaunchTv,
}: AdminDashboardProps) {
  const [navTab, setNavTab] = useState<AdminNavTab>('display');
  const [devices, setDevices] = useState<Device[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [manifest, setManifest] = useState<TvManifest | null>(null);
  const [ads, setAds] = useState<Advertisement[]>([]);
  const [reportRows, setReportRows] = useState<AdReportRow[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('media');
  const [selectedSection, setSelectedSection] = useState<0 | 1 | 2>(0);
  const [presentationMode, setPresentationMode] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadDevices = useCallback(async () => {
    const res = await api.getDevices(token);
    setDevices(res.devices);
    setSelectedDeviceId((prev) => {
      if (prev && res.devices.some((d) => d.id === prev)) return prev;
      return res.devices[0]?.id ?? '';
    });
  }, [token]);

  const loadWorkspace = useCallback(
    async (deviceId: string) => {
      if (!deviceId) return;
      const ws = await api.getWorkspace(token, deviceId);
      setManifest(ws);
    },
    [token]
  );

  const loadAdsAndReports = useCallback(async () => {
    const [adsRes, repRes] = await Promise.all([api.getAds(token), api.getAdReports(token)]);
    setAds(adsRes.advertisements);
    setReportRows(repRes.rows);
  }, [token]);

  // Initial load
  useEffect(() => {
    let active = true;
    async function boot() {
      try {
        await Promise.all([loadDevices(), loadAdsAndReports()]);
      } finally {
        if (active) setLoading(false);
      }
    }
    boot();
    return () => {
      active = false;
    };
  }, [loadDevices, loadAdsAndReports]);

  // Load workspace whenever selected device changes
  useEffect(() => {
    if (selectedDeviceId) {
      loadWorkspace(selectedDeviceId);
    }
  }, [selectedDeviceId, loadWorkspace]);

  // Real-time Admin WebSocket listener (in-band auth handshake — never leaks token in URL)
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', role: 'admin', token }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as { type?: string };
        if (
          msg.type === 'tv:presence' ||
          msg.type === 'tv:paired' ||
          msg.type === 'tv:playing-ads'
        ) {
          loadDevices();
        }
        if (msg.type === 'tv:sync-ack' || msg.type === 'tv:playback-event') {
          loadAdsAndReports();
          loadDevices();
        }
      } catch {
        // ignore
      }
    };

    return () => ws.close();
  }, [token, loadDevices, loadAdsAndReports]);

  // Exit Full-Screen Presentation Mode on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && presentationMode) {
        exitPresentationMode();
      }
    };
    const onFsChange = () => {
      if (!document.fullscreenElement && presentationMode) {
        // Keep presentation state controllable even if browser fullscreen is exited
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [presentationMode]);

  async function enterPresentationMode() {
    setPresentationMode(true);
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      // gracefully stay in borderless full-viewport presentation mode inside iframes
    }
  }

  async function exitPresentationMode() {
    setPresentationMode(false);
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
  }

  async function handleQuickToggleGlobalPause() {
    if (!manifest) return;
    const res = await api.updateDevice(token, manifest.device.id, {
      isPaused: !manifest.device.isPaused,
    });
    setManifest((prev) => (prev ? { ...prev, device: res.device } : prev));
    loadDevices();
  }

  async function handleQuickToggleSectionPause(sectionIndex: 0 | 1 | 2) {
    if (!manifest) return;
    const current = manifest.sectionSettings.find((s) => s.sectionIndex === sectionIndex);
    await api.updateSectionSettings(token, manifest.device.id, sectionIndex, {
      isPaused: !(current?.isPaused ?? false),
    });
    await loadWorkspace(manifest.device.id);
  }

  async function handleQuickPresetChange(presetId: string) {
    if (!manifest) return;
    const found = LAYOUT_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    const res = await api.updateDevice(token, manifest.device.id, {
      layoutPreset: found.id,
      sectionWidths: found.widths,
    });
    setManifest((prev) => (prev ? { ...prev, device: res.device } : prev));
    loadDevices();
  }

  // Full-Screen Presentation Mode: hide ALL editing panels and navigation chrome
  if (presentationMode && manifest) {
    return (
      <div
        data-testid="presentation-mode-stage"
        className="fixed inset-0 z-50 w-screen h-screen bg-black overflow-hidden group"
      >
        <DisplayStage manifest={manifest} mode="presentation" />
        <button
          type="button"
          onClick={exitPresentationMode}
          aria-label="Exit Full Screen Presentation"
          className="fixed top-4 right-4 z-50 inline-flex items-center gap-1.5 rounded-lg bg-slate-950/80 hover:bg-slate-900 text-white px-3.5 py-2 text-xs font-semibold border border-white/15 opacity-20 hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>Exit Presentation</span>
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 lg:gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => setNavTab('display')}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          ScreenCraft
        </button>

        {/* Zone 2: Clean Single-Line Text Navigation Links (Desktop) */}
        <nav
          aria-label="Main navigation"
          className="hidden md:flex items-center gap-6 lg:gap-7"
        >
          {(
            [
              { id: 'display', label: 'Display' },
              { id: 'schedules', label: 'Schedules' },
              { id: 'ads', label: 'Ads' },
              { id: 'displays', label: 'Displays' },
            ] as const
          ).map((item) => {
            const active = navTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setNavTab(item.id)}
                className={`py-4 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-blue-600 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            disabled={!manifest}
            onClick={enterPresentationMode}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Full Screen</span>
          </button>
        </div>
      </header>

      {/* Mobile Navigation Strip (visible below md breakpoint) */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center justify-around bg-white border-b border-slate-200 px-2"
      >
        {(
          [
            { id: 'display', label: 'Display' },
            { id: 'schedules', label: 'Schedules' },
            { id: 'ads', label: 'Ads' },
            { id: 'displays', label: 'Displays' },
          ] as const
        ).map((item) => {
          const active = navTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setNavTab(item.id)}
              className={`py-2.5 px-2 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-500'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content Area */}
      {loading || !manifest ? (
        <div className="flex-1 flex items-center justify-center p-12 text-sm text-slate-500">
          Loading display workspace...
        </div>
      ) : navTab === 'display' ? (
        <main className="flex-1 flex flex-col min-h-0">
          {/* Compact Contextual Display Toolbar */}
          <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="active-display-select" className="sr-only">
                Active Display
              </label>
              <select
                id="active-display-select"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.pairingCode})
                  </option>
                ))}
              </select>

              <div className="hidden md:flex items-center gap-1 bg-slate-100 p-0.5 rounded-md">
                {LAYOUT_PRESETS.slice(0, 4).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleQuickPresetChange(preset.id)}
                    className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded transition-colors whitespace-nowrap cursor-pointer ${
                      manifest.device.layoutPreset === preset.id
                        ? 'bg-white text-slate-900 font-semibold shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {preset.id === '100' ? '100%' : preset.id}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleQuickToggleGlobalPause}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                {manifest.device.isPaused ? (
                  <>
                    <Play className="w-3.5 h-3.5 text-blue-600" />
                    <span>Resume All</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause All</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => onLaunchTv(manifest.device.pairingCode)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <Tv className="w-3.5 h-3.5" />
                <span>TV Mode</span>
              </button>

              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-expanded={drawerOpen}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                {drawerOpen ? (
                  <>
                    <PanelRightClose className="w-3.5 h-3.5" />
                    <span>Hide Controls</span>
                  </>
                ) : (
                  <>
                    <PanelRightOpen className="w-3.5 h-3.5" />
                    <span>Controls</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                title="Sign out"
                className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Full-Height Multi-Section Display Stage + Collapsible Studio Inspector */}
          <div className="flex-1 flex flex-col lg:flex-row lg:h-[calc(100vh-7rem)]">
            {/* Live Multi-Section Stage */}
            <div className="h-[260px] sm:h-[360px] lg:h-full lg:flex-1 bg-slate-950 relative overflow-hidden">
              <DisplayStage
                manifest={manifest}
                mode="edit"
                onSelectSectionForEdit={(idx) => {
                  setSelectedSection(idx);
                  setDrawerTab('media');
                  setDrawerOpen(true);
                }}
                onQuickTogglePause={handleQuickToggleSectionPause}
                onQuickUpload={(idx) => {
                  setSelectedSection(idx);
                  setDrawerTab('media');
                  setDrawerOpen(true);
                }}
              />
            </div>

            {/* Side Studio Controls Drawer */}
            {drawerOpen && (
              <aside
                aria-label="Display settings and media controls"
                className="w-full lg:w-[390px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col max-h-[calc(100vh-7rem)]"
              >
                <div className="p-3 border-b border-slate-200 flex items-center gap-1 bg-slate-50/70">
                  <button
                    type="button"
                    onClick={() => setDrawerTab('media')}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      drawerTab === 'media'
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Media & Sections</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('layout')}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      drawerTab === 'layout'
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Layout Settings</span>
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4">
                  {drawerTab === 'layout' ? (
                    <LayoutSettingsPanel
                      token={token}
                      device={manifest.device}
                      onDeviceUpdated={(updatedDevice) => {
                        setManifest((prev) => (prev ? { ...prev, device: updatedDevice } : prev));
                        loadDevices();
                      }}
                    />
                  ) : (
                    <MediaManagerPanel
                      token={token}
                      manifest={manifest}
                      selectedSection={selectedSection}
                      onSelectSection={setSelectedSection}
                      onRefreshWorkspace={() => loadWorkspace(manifest.device.id)}
                    />
                  )}
                </div>
              </aside>
            )}
          </div>
        </main>
      ) : navTab === 'schedules' ? (
        <main className="flex-1">
          <AnnouncementsSchedulesView
            token={token}
            manifest={manifest}
            devices={devices}
            onRefreshWorkspace={() => loadWorkspace(manifest.device.id)}
          />
        </main>
      ) : navTab === 'ads' ? (
        <main className="flex-1">
          <AdsManager
            token={token}
            devices={devices}
            ads={ads}
            reportRows={reportRows}
            onRefreshAds={loadAdsAndReports}
          />
        </main>
      ) : (
        <main className="flex-1">
          <DisplaysAccountView
            token={token}
            user={user}
            devices={devices}
            selectedDeviceId={selectedDeviceId}
            onSelectDevice={(id) => {
              setSelectedDeviceId(id);
              setNavTab('display');
            }}
            onDevicesChanged={async () => {
              await loadDevices();
              if (selectedDeviceId) await loadWorkspace(selectedDeviceId);
            }}
            onUserUpdated={onUserUpdated}
            onLogout={onLogout}
            onLaunchTv={onLaunchTv}
          />
        </main>
      )}
    </div>
  );
}
