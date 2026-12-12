import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Advertisement,
  PlaybackEventPayload,
  SectionSettings,
  TvManifest,
} from '../types/signage';
import {
  DEFAULT_TEXT_CONFIG,
  getSectionPlaylist,
  isAdvertisementDue,
  isAnnouncementActiveAt,
  isSafeMediaUrl,
  resolveActivePlaylistSlot,
} from '../utils/signageLogic';
import { SectionPlayer, TextSlideCanvas } from './SectionPlayer';

interface DisplayStageProps {
  manifest: TvManifest;
  mode: 'edit' | 'presentation' | 'tv';
  resolvedUrlMap?: Map<string, string>;
  onSelectSectionForEdit?: (sectionIndex: 0 | 1 | 2) => void;
  onQuickTogglePause?: (sectionIndex: 0 | 1 | 2) => void;
  onQuickUpload?: (sectionIndex: 0 | 1 | 2) => void;
  onAdPlaybackComplete?: (event: PlaybackEventPayload) => void;
  onPlayingAdsChange?: (adIds: string[]) => void;
}

export function DisplayStage({
  manifest,
  mode,
  resolvedUrlMap,
  onSelectSectionForEdit,
  onQuickTogglePause,
  onQuickUpload,
  onAdPlaybackComplete,
  onPlayingAdsChange,
}: DisplayStageProps) {
  const [now, setNow] = useState(() => new Date());
  const [activeFullscreenAd, setActiveFullscreenAd] = useState<{
    ad: Advertisement;
    startedAt: string;
  } | null>(null);
  const [activeSectionAds, setActiveSectionAds] = useState<
    Record<0 | 1 | 2, Advertisement | null>
  >({ 0: null, 1: null, 2: null });

  const lastPlayedRef = useRef<Map<string, number>>(new Map());
  const adVideoRef = useRef<HTMLVideoElement | null>(null);

  // Keep clock & schedule evaluation fresh every 5 seconds
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const { slot: activeSlot } = useMemo(
    () => resolveActivePlaylistSlot(manifest.schedules, now),
    [manifest.schedules, now]
  );

  // Filter currently active announcements
  const activeAnnouncements = useMemo(
    () => manifest.announcements.filter((a) => isAnnouncementActiveAt(a, now)),
    [manifest.announcements, now]
  );

  const globalTickerAnnouncements = useMemo(
    () => activeAnnouncements.filter((a) => a.sectionIndex === -1),
    [activeAnnouncements]
  );

  // Evaluate scheduled advertisements on TV and Presentation modes
  useEffect(() => {
    if (manifest.device.isPaused) return;
    if (mode === 'edit') return; // Keep editing preview calm unless presenting or on TV

    const deviceId = manifest.device.id;

    // 1. Check fullscreen ads if none is currently showing
    if (!activeFullscreenAd) {
      const dueFullscreen = manifest.advertisements.find(
        (ad) =>
          ad.placement === 'fullscreen' &&
          isAdvertisementDue(ad, deviceId, now, lastPlayedRef.current.get(ad.id))
      );
      if (dueFullscreen) {
        setActiveFullscreenAd({ ad: dueFullscreen, startedAt: new Date().toISOString() });
        return;
      }
    }

    // 2. Check section-placed or interstitial ads
    const placements: { idx: 0 | 1 | 2; match: string[] }[] = [
      { idx: 0, match: ['section-0', 'playlist-interstitial'] },
      { idx: 1, match: ['section-1'] },
      { idx: 2, match: ['section-2'] },
    ];

    for (const { idx, match } of placements) {
      if (activeSectionAds[idx]) continue;
      if ((manifest.device.sectionWidths[idx] ?? 0) <= 0) continue;
      const dueAd = manifest.advertisements.find(
        (ad) =>
          match.includes(ad.placement) &&
          isAdvertisementDue(ad, deviceId, now, lastPlayedRef.current.get(ad.id))
      );
      if (dueAd) {
        setActiveSectionAds((prev) => ({ ...prev, [idx]: dueAd }));
      }
    }
  }, [
    now,
    manifest.advertisements,
    manifest.device.id,
    manifest.device.isPaused,
    manifest.device.sectionWidths,
    activeFullscreenAd,
    activeSectionAds,
    mode,
  ]);

  // Clear active ads if they are paused or deleted remotely
  useEffect(() => {
    const publishedIds = new Set(
      manifest.advertisements.filter((a) => a.status === 'published').map((a) => a.id)
    );
    if (activeFullscreenAd && !publishedIds.has(activeFullscreenAd.ad.id)) {
      setActiveFullscreenAd(null);
    }
    setActiveSectionAds((prev) => {
      let changed = false;
      const next = { ...prev };
      ([0, 1, 2] as const).forEach((idx) => {
        if (next[idx] && !publishedIds.has(next[idx]!.id)) {
          next[idx] = null;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [manifest.advertisements, activeFullscreenAd]);

  // Report currently playing ads upward (for TV WebSocket heartbeat -> Admin Dashboard)
  useEffect(() => {
    if (!onPlayingAdsChange) return;
    const ids: string[] = [];
    if (activeFullscreenAd) ids.push(activeFullscreenAd.ad.id);
    ([0, 1, 2] as const).forEach((idx) => {
      if (activeSectionAds[idx]) ids.push(activeSectionAds[idx]!.id);
    });
    onPlayingAdsChange(ids);
  }, [activeFullscreenAd, activeSectionAds, onPlayingAdsChange]);

  const finishFullscreenAd = useCallback(
    (ad: Advertisement, startedAt: string) => {
      const completedAt = new Date().toISOString();
      lastPlayedRef.current.set(ad.id, Date.now());
      setActiveFullscreenAd(null);
      if (onAdPlaybackComplete) {
        onAdPlaybackComplete({
          adId: ad.id,
          startedAt,
          completedAt,
          durationSec: Math.max(1, ad.durationSec),
          placement: ad.placement,
        });
      }
    },
    [onAdPlaybackComplete]
  );

  // Timer for fullscreen image/text ads
  useEffect(() => {
    if (!activeFullscreenAd) return;
    if (activeFullscreenAd.ad.type === 'video') return;
    const timer = window.setTimeout(() => {
      finishFullscreenAd(activeFullscreenAd.ad, activeFullscreenAd.startedAt);
    }, Math.max(3, activeFullscreenAd.ad.durationSec) * 1000);
    return () => window.clearTimeout(timer);
  }, [activeFullscreenAd, finishFullscreenAd]);

  const handleSectionAdComplete = useCallback(
    (sectionIdx: 0 | 1 | 2, ad: Advertisement, startedAt: string) => {
      const completedAt = new Date().toISOString();
      lastPlayedRef.current.set(ad.id, Date.now());
      setActiveSectionAds((prev) => ({ ...prev, [sectionIdx]: null }));
      if (onAdPlaybackComplete) {
        onAdPlaybackComplete({
          adId: ad.id,
          startedAt,
          completedAt,
          durationSec: Math.max(1, ad.durationSec),
          placement: ad.placement,
        });
      }
    },
    [onAdPlaybackComplete]
  );

  function getSettings(sectionIndex: 0 | 1 | 2): SectionSettings {
    const found = manifest.sectionSettings.find((s) => s.sectionIndex === sectionIndex);
    return (
      found ?? {
        deviceId: manifest.device.id,
        sectionIndex,
        isPaused: false,
        loopPlaylist: true,
        defaultImageDuration: 8,
        autoplayVideo: true,
        mutedVideo: true,
        volume: 0.8,
      }
    );
  }

  function resolveUrl(url: string | null): string | null {
    if (!url || !isSafeMediaUrl(url)) return null;
    if (resolvedUrlMap && resolvedUrlMap.has(url)) {
      return resolvedUrlMap.get(url) ?? url;
    }
    return url;
  }

  const widths = manifest.device.sectionWidths;
  const isPortrait = manifest.device.orientation === 'portrait';
  const activeGlobalTicker = globalTickerAnnouncements[0] ?? null;

  return (
    <div
      data-testid="display-stage"
      data-layout-preset={manifest.device.layoutPreset}
      data-orientation={manifest.device.orientation}
      className="relative w-full h-full bg-black flex flex-col overflow-hidden"
    >
      {/* Main Multi-Section Viewport */}
      <div
        className={`relative flex-1 min-h-0 flex ${
          isPortrait ? 'flex-col' : 'flex-row'
        } divide-x divide-white/10`}
      >
        {([0, 1, 2] as const).map((idx) => {
          const w = widths[idx] ?? 0;
          if (w <= 0) return null;
          const playlist = getSectionPlaylist(manifest.mediaItems, idx, activeSlot);
          const sectionAnns = activeAnnouncements.filter((a) => a.sectionIndex === idx);

          return isPortrait ? (
            <div
              key={idx}
              style={{ height: `${w}%`, flexBasis: `${w}%` }}
              className="w-full min-h-0 overflow-hidden border-b border-white/10 last:border-b-0"
            >
              <SectionPlayer
                sectionIndex={idx}
                widthPercent={100}
                items={playlist}
                settings={getSettings(idx)}
                globalPaused={manifest.device.isPaused}
                transitionStyle={manifest.device.transitionStyle}
                sectionAnnouncements={sectionAnns}
                activeSectionAd={activeSectionAds[idx]}
                onSectionAdComplete={(ad, startedAt) =>
                  handleSectionAdComplete(idx, ad, startedAt)
                }
                mode={mode}
                resolvedUrlMap={resolvedUrlMap}
                onSelectSectionForEdit={onSelectSectionForEdit}
                onQuickTogglePause={onQuickTogglePause}
                onQuickUpload={onQuickUpload}
              />
            </div>
          ) : (
            <SectionPlayer
              key={idx}
              sectionIndex={idx}
              widthPercent={w}
              items={playlist}
              settings={getSettings(idx)}
              globalPaused={manifest.device.isPaused}
              transitionStyle={manifest.device.transitionStyle}
              sectionAnnouncements={sectionAnns}
              activeSectionAd={activeSectionAds[idx]}
              onSectionAdComplete={(ad, startedAt) =>
                handleSectionAdComplete(idx, ad, startedAt)
              }
              mode={mode}
              resolvedUrlMap={resolvedUrlMap}
              onSelectSectionForEdit={onSelectSectionForEdit}
              onQuickTogglePause={onQuickTogglePause}
              onQuickUpload={onQuickUpload}
            />
          );
        })}
      </div>

      {/* Global Bottom Announcement Ticker / Fixed Bar */}
      {activeGlobalTicker && (
        <div
          data-testid="global-announcement-bar"
          className="shrink-0 overflow-hidden px-4 py-2.5 border-t border-white/10 flex items-center"
          style={{
            backgroundColor: activeGlobalTicker.bgColor,
            color: activeGlobalTicker.textColor,
            fontSize: `${activeGlobalTicker.fontSize}px`,
          }}
        >
          {activeGlobalTicker.mode === 'ticker' ? (
            <div className="w-full overflow-hidden">
              <div
                className="animate-ticker-x font-medium tracking-wide"
                style={{
                  animationDuration: `${Math.max(8, 28 - activeGlobalTicker.scrollSpeed * 1.8)}s`,
                }}
              >
                <span className="pr-14">
                  {globalTickerAnnouncements.map((a) => a.message).join('   ·   ')}
                </span>
                <span className="pr-14" aria-hidden="true">
                  {globalTickerAnnouncements.map((a) => a.message).join('   ·   ')}
                </span>
              </div>
            </div>
          ) : (
            <p className="w-full text-center font-medium truncate">
              {activeGlobalTicker.message}
            </p>
          )}
        </div>
      )}

      {/* Optional Subtle Live Clock Overlay (clear of global ticker bar) */}
      {manifest.device.showClock && (
        <div
          className={`pointer-events-none absolute right-3 z-20 rounded-md bg-black/60 backdrop-blur-sm px-2.5 py-1 font-mono text-xs tabular-nums text-white/95 border border-white/10 ${
            activeGlobalTicker ? 'bottom-14' : 'bottom-3'
          }`}
        >
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      )}

      {/* Full-Screen Advertisement Takeover Overlay */}
      {activeFullscreenAd && (
        <div
          data-testid="fullscreen-ad-overlay"
          className="absolute inset-0 z-40 bg-black flex items-center justify-center"
        >
          {activeFullscreenAd.ad.type === 'image' &&
          resolveUrl(activeFullscreenAd.ad.mediaUrl) ? (
            <img
              src={resolveUrl(activeFullscreenAd.ad.mediaUrl)!}
              alt={activeFullscreenAd.ad.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : activeFullscreenAd.ad.type === 'video' &&
            resolveUrl(activeFullscreenAd.ad.mediaUrl) ? (
            <video
              ref={adVideoRef}
              src={resolveUrl(activeFullscreenAd.ad.mediaUrl)!}
              autoPlay
              muted
              playsInline
              onEnded={() =>
                finishFullscreenAd(activeFullscreenAd.ad, activeFullscreenAd.startedAt)
              }
              onError={() =>
                finishFullscreenAd(activeFullscreenAd.ad, activeFullscreenAd.startedAt)
              }
              className="w-full h-full object-cover"
            />
          ) : (
            <TextSlideCanvas
              config={activeFullscreenAd.ad.textConfig || DEFAULT_TEXT_CONFIG}
            />
          )}
        </div>
      )}
    </div>
  );
}
