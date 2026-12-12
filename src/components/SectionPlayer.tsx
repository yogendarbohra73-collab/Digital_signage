import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  Advertisement,
  Announcement,
  MediaItem,
  SectionSettings,
  TextStyleConfig,
  TransitionStyle,
} from '../types/signage';
import {
  DEFAULT_TEXT_CONFIG,
  getNextPlaylistIndex,
  isSafeMediaUrl,
} from '../utils/signageLogic';

interface SectionPlayerProps {
  sectionIndex: 0 | 1 | 2;
  widthPercent: number;
  items: MediaItem[];
  settings: SectionSettings;
  globalPaused: boolean;
  transitionStyle: TransitionStyle;
  sectionAnnouncements: Announcement[];
  activeSectionAd: Advertisement | null;
  onSectionAdComplete?: (ad: Advertisement, startedAt: string) => void;
  mode: 'edit' | 'presentation' | 'tv';
  resolvedUrlMap?: Map<string, string>;
  onSelectSectionForEdit?: (sectionIndex: 0 | 1 | 2) => void;
  onQuickTogglePause?: (sectionIndex: 0 | 1 | 2) => void;
  onQuickUpload?: (sectionIndex: 0 | 1 | 2) => void;
}

function getFontFamilyClass(family: TextStyleConfig['fontFamily']): string {
  switch (family) {
    case 'display':
      return 'font-display';
    case 'serif':
      return 'font-serif';
    case 'mono':
      return 'font-mono';
    default:
      return 'font-sans';
  }
}

export function TextSlideCanvas({
  config,
  compact = false,
  narrow = false,
}: {
  config: TextStyleConfig;
  compact?: boolean;
  narrow?: boolean;
}) {
  const [lineIndex, setLineIndex] = useState(0);
  const lines = config.content
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  useEffect(() => {
    setLineIndex(0);
    if (config.scrollMode !== 'rotate' || lines.length <= 1) return;
    const intervalMs = Math.max(1500, (11 - Math.min(10, Math.max(1, config.scrollSpeed))) * 700);
    const timer = window.setInterval(() => {
      setLineIndex((prev) => (prev + 1) % lines.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [config.content, config.scrollMode, config.scrollSpeed, lines.length]);

  const speedDurationSec = Math.max(4, 24 - Math.min(10, Math.max(1, config.scrollSpeed)) * 1.8);
  const baseFontSize = compact
    ? Math.max(12, Math.round(config.fontSize * 0.55))
    : narrow
      ? Math.min(config.fontSize, 13)
      : config.fontSize;
  const fontWeight =
    config.fontWeight === 'bold' ? 700 : config.fontWeight === 'semibold' ? 600 : 400;

  const tickerText = config.content.replace(/\n+/g, '   ·   ');

  return (
    <div
      className={`w-full h-full flex flex-col justify-center overflow-hidden ${
        narrow ? 'px-2 py-4' : 'p-6'
      } ${getFontFamilyClass(config.fontFamily)}`}
      style={{
        backgroundColor: config.backgroundColor || '#0F172A',
        color: config.color || '#FFFFFF',
        textAlign: config.textAlign || 'center',
      }}
    >
      {config.scrollMode === 'horizontal' ? (
        <div className="w-full overflow-hidden whitespace-nowrap">
          <div
            className="animate-ticker-x gap-12"
            style={{
              fontSize: `${baseFontSize}px`,
              fontWeight,
              fontStyle: config.fontStyle || 'normal',
              animationDuration: `${speedDurationSec}s`,
            }}
          >
            <span className="pr-12">{tickerText}</span>
            <span className="pr-12" aria-hidden="true">
              {tickerText}
            </span>
          </div>
        </div>
      ) : config.scrollMode === 'vertical' ? (
        <div className="w-full h-full overflow-hidden flex items-center justify-center">
          <div
            className="animate-ticker-y w-full whitespace-pre-line break-words leading-relaxed"
            style={{
              fontSize: `${baseFontSize}px`,
              fontWeight,
              fontStyle: config.fontStyle || 'normal',
              animationDuration: `${speedDurationSec}s`,
            }}
          >
            {config.content}
          </div>
        </div>
      ) : config.scrollMode === 'rotate' ? (
        <div
          key={lineIndex}
          className="transition-opacity duration-300 leading-snug break-words [text-wrap:balance]"
          style={{
            fontSize: `${baseFontSize}px`,
            fontWeight,
            fontStyle: config.fontStyle || 'normal',
          }}
        >
          {lines[lineIndex] || config.content}
        </div>
      ) : (
        <div
          className="whitespace-pre-line leading-snug break-words"
          style={{
            fontSize: `${baseFontSize}px`,
            fontWeight,
            fontStyle: config.fontStyle || 'normal',
          }}
        >
          {config.content}
        </div>
      )}
    </div>
  );
}

export function SectionPlayer({
  sectionIndex,
  widthPercent,
  items,
  settings,
  globalPaused,
  transitionStyle,
  sectionAnnouncements,
  activeSectionAd,
  onSectionAdComplete,
  mode,
  resolvedUrlMap,
  onSelectSectionForEdit,
  onQuickTogglePause,
  onQuickUpload,
}: SectionPlayerProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [previousItem, setPreviousItem] = useState<MediaItem | null>(null);
  const [mediaErrorId, setMediaErrorId] = useState<string | null>(null);
  const [localVideoPaused, setLocalVideoPaused] = useState(false);
  const [localMuted, setLocalMuted] = useState(settings.mutedVideo);
  const [localVolume, setLocalVolume] = useState(settings.volume);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const adVideoRef = useRef<HTMLVideoElement | null>(null);
  const adStartRef = useRef<string | null>(null);

  const isPaused = globalPaused || settings.isPaused;

  useEffect(() => {
    setLocalMuted(settings.mutedVideo);
    setLocalVolume(settings.volume);
  }, [settings.mutedVideo, settings.volume]);

  // Keep index valid when playlist changes
  useEffect(() => {
    if (items.length === 0) {
      setCurrentIndex(0);
      setPreviousItem(null);
      return;
    }
    if (currentIndex >= items.length) {
      setCurrentIndex(0);
    }
  }, [items.length, currentIndex]);

  const currentItem = items[currentIndex] ?? null;

  // Handle section-targeted Advertisement duration timer (for image/text ads)
  useEffect(() => {
    if (!activeSectionAd) {
      adStartRef.current = null;
      return;
    }
    adStartRef.current = new Date().toISOString();
    if (activeSectionAd.type === 'video') {
      // Video ad finishes on onEnded (or fallback safety timer)
      return;
    }
    const timer = window.setTimeout(() => {
      if (onSectionAdComplete && adStartRef.current) {
        onSectionAdComplete(activeSectionAd, adStartRef.current);
      }
    }, Math.max(3, activeSectionAd.durationSec) * 1000);

    return () => window.clearTimeout(timer);
  }, [activeSectionAd, onSectionAdComplete]);

  // Handle regular playlist item timer (images, text, or timed videos)
  useEffect(() => {
    if (activeSectionAd || isPaused || !currentItem || items.length === 0) return;

    // For videos with durationSec === 0, rely on HTML5 video `onEnded` unless looping a single item
    if (currentItem.type === 'video' && currentItem.durationSec <= 0 && !mediaErrorId) {
      return;
    }

    const durationSec =
      currentItem.type === 'image'
        ? currentItem.durationSec || settings.defaultImageDuration || 8
        : currentItem.durationSec || 10;

    const timer = window.setTimeout(() => {
      advanceToNext();
    }, Math.max(2, durationSec) * 1000);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeSectionAd,
    isPaused,
    currentItem?.id,
    currentItem?.durationSec,
    currentItem?.type,
    items.length,
    settings.loopPlaylist,
    settings.defaultImageDuration,
    mediaErrorId,
  ]);

  // Sync video element play/pause & audio state
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = localMuted || (currentItem?.muted ?? true);
    el.volume = Math.max(0, Math.min(1, localVolume));
    if (isPaused || localVideoPaused) {
      el.pause();
    } else if (settings.autoplayVideo || mode !== 'edit') {
      el.play().catch(() => {
        // Fallback to muted autoplay if browser blocks unmuted autoplay
        el.muted = true;
        setLocalMuted(true);
        el.play().catch(() => {});
      });
    }
  }, [isPaused, localVideoPaused, localMuted, localVolume, currentItem?.id, currentItem?.muted, settings.autoplayVideo, mode]);

  function advanceToNext() {
    if (items.length === 0) return;
    const nextIdx = getNextPlaylistIndex(currentIndex, items.length, settings.loopPlaylist);
    if (nextIdx === null) return;
    if (currentItem && nextIdx !== currentIndex) {
      setPreviousItem(currentItem);
    }
    setMediaErrorId(null);
    setCurrentIndex(nextIdx);
  }

  function resolveUrl(url: string | null): string | null {
    if (!url || !isSafeMediaUrl(url)) return null;
    if (resolvedUrlMap && resolvedUrlMap.has(url)) {
      return resolvedUrlMap.get(url) ?? url;
    }
    return url;
  }

  const transitionClass =
    transitionStyle === 'fade'
      ? 'transition-opacity duration-500'
      : transitionStyle === 'slide'
        ? 'transition-transform duration-500'
        : '';

  const activeAnnouncement = sectionAnnouncements[0] ?? null;

  return (
    <section
      data-testid={`display-section-${sectionIndex}`}
      aria-label={`Display Section ${sectionIndex + 1}`}
      className="relative h-full bg-black overflow-hidden select-none group"
      style={{
        width: `${widthPercent}%`,
        flexBasis: `${widthPercent}%`,
        transition: 'width 300ms cubic-bezier(0.16, 1, 0.3, 1), flex-basis 300ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      {/* Keep previous visual rendered underneath during crossfade to guarantee zero blank screen */}
      {previousItem && previousItem.type === 'image' && resolveUrl(previousItem.url) && (
        <img
          src={resolveUrl(previousItem.url)!}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className={`absolute inset-0 w-full h-full ${
            previousItem.fitMode === 'contain' ? 'object-contain' : 'object-cover'
          }`}
        />
      )}

      {/* Active Section-Targeted Advertisement Takeover */}
      {activeSectionAd ? (
        <div
          key={`ad-${activeSectionAd.id}`}
          data-testid={`section-ad-${sectionIndex}`}
          className="relative z-10 w-full h-full bg-black"
        >
          {activeSectionAd.type === 'image' && resolveUrl(activeSectionAd.mediaUrl) ? (
            <img
              src={resolveUrl(activeSectionAd.mediaUrl)!}
              alt={activeSectionAd.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : activeSectionAd.type === 'video' && resolveUrl(activeSectionAd.mediaUrl) ? (
            <video
              ref={adVideoRef}
              src={resolveUrl(activeSectionAd.mediaUrl)!}
              autoPlay
              muted
              playsInline
              onEnded={() => {
                if (onSectionAdComplete && adStartRef.current) {
                  onSectionAdComplete(activeSectionAd, adStartRef.current);
                }
              }}
              onError={() => {
                if (onSectionAdComplete && adStartRef.current) {
                  onSectionAdComplete(activeSectionAd, adStartRef.current);
                }
              }}
              className="w-full h-full object-cover"
            />
          ) : (
            <TextSlideCanvas config={activeSectionAd.textConfig || DEFAULT_TEXT_CONFIG} />
          )}
        </div>
      ) : currentItem ? (
        <div
          key={currentItem.id}
          className={`relative z-10 w-full h-full ${transitionClass}`}
        >
          {currentItem.type === 'image' ? (
            resolveUrl(currentItem.url) && mediaErrorId !== currentItem.id ? (
              <img
                src={resolveUrl(currentItem.url)!}
                alt={currentItem.title}
                referrerPolicy="no-referrer"
                onError={() => setMediaErrorId(currentItem.id)}
                className={`w-full h-full ${
                  currentItem.fitMode === 'contain' ? 'object-contain bg-black' : 'object-cover'
                }`}
              />
            ) : (
              <div className="w-full h-full bg-slate-900 text-slate-300 flex flex-col items-center justify-center p-6 text-center gap-2">
                <ImageIcon className="w-8 h-8 text-slate-500" />
                <p className="text-sm font-medium">{currentItem.title}</p>
                <p className="text-xs text-slate-400">Image unavailable — skipping cleanly</p>
              </div>
            )
          ) : currentItem.type === 'video' ? (
            resolveUrl(currentItem.url) && mediaErrorId !== currentItem.id ? (
              <div className="relative w-full h-full bg-black">
                <video
                  ref={videoRef}
                  src={resolveUrl(currentItem.url)!}
                  autoPlay={settings.autoplayVideo && !isPaused}
                  loop={currentItem.loopItem || (items.length === 1 && settings.loopPlaylist)}
                  muted={localMuted}
                  playsInline
                  onEnded={() => {
                    if (!currentItem.loopItem) {
                      advanceToNext();
                    }
                  }}
                  onError={() => setMediaErrorId(currentItem.id)}
                  className={`w-full h-full ${
                    currentItem.fitMode === 'contain' ? 'object-contain' : 'object-cover'
                  }`}
                />
                {/* Interactive video controls visible only in edit mode */}
                {mode === 'edit' && (
                  <div className="absolute bottom-3 left-3 right-3 z-20 flex items-center gap-2 bg-slate-950/80 backdrop-blur-sm text-white px-3 py-1.5 rounded-lg opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => setLocalVideoPaused((p) => !p)}
                      aria-label={localVideoPaused ? 'Play video' : 'Pause video'}
                      className="p-1 hover:text-blue-400 cursor-pointer"
                    >
                      {localVideoPaused ? (
                        <Play className="w-4 h-4" />
                      ) : (
                        <Pause className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLocalMuted((m) => !m)}
                      aria-label={localMuted ? 'Unmute video' : 'Mute video'}
                      className="p-1 hover:text-blue-400 cursor-pointer"
                    >
                      {localMuted ? (
                        <VolumeX className="w-4 h-4" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={localMuted ? 0 : localVolume}
                      aria-label={`Section ${sectionIndex + 1} volume`}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setLocalVolume(v);
                        if (v > 0) setLocalMuted(false);
                      }}
                      className="w-20 accent-blue-500 cursor-pointer"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="w-full h-full bg-slate-900 text-slate-300 flex flex-col items-center justify-center p-6 text-center gap-2">
                <Film className="w-8 h-8 text-slate-500" />
                <p className="text-sm font-medium">{currentItem.title}</p>
                <p className="text-xs text-slate-400">Video format not supported on this browser</p>
              </div>
            )
          ) : (
            <TextSlideCanvas
              config={currentItem.textConfig || DEFAULT_TEXT_CONFIG}
              narrow={widthPercent <= 18}
            />
          )}
        </div>
      ) : (
        <div className="relative z-10 w-full h-full bg-slate-950 flex flex-col items-center justify-center text-slate-400 p-4 text-center gap-3">
          <p className="text-sm font-medium text-slate-300">Section {sectionIndex + 1}</p>
          <p className="text-xs text-slate-500 max-w-[180px]">
            No media assigned yet.
          </p>
          {mode === 'edit' && onQuickUpload && (
            <button
              type="button"
              onClick={() => onQuickUpload(sectionIndex)}
              className="inline-flex items-center gap-1.5 rounded-md bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-medium text-white transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Add Media</span>
            </button>
          )}
        </div>
      )}

      {/* Section-Assigned Announcement Overlay */}
      {activeAnnouncement && (
        <div
          className="absolute bottom-0 left-0 right-0 z-20 overflow-hidden px-3 py-2"
          style={{
            backgroundColor: activeAnnouncement.bgColor,
            color: activeAnnouncement.textColor,
            fontSize: `${activeAnnouncement.fontSize}px`,
          }}
        >
          {activeAnnouncement.mode === 'ticker' ? (
            <div
              className="animate-ticker-x font-medium"
              style={{
                animationDuration: `${Math.max(5, 22 - activeAnnouncement.scrollSpeed * 1.5)}s`,
              }}
            >
              <span className="pr-10">{activeAnnouncement.message}</span>
              <span className="pr-10" aria-hidden="true">
                {activeAnnouncement.message}
              </span>
            </div>
          ) : (
            <p className="text-center font-medium truncate">{activeAnnouncement.message}</p>
          )}
        </div>
      )}

      {/* Editing-Mode Independent Section Controls (Completely Hidden in Presentation & TV Mode) */}
      {mode === 'edit' && (
        <>
          <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5 rounded-md bg-slate-950/80 backdrop-blur-sm px-2 py-1 text-[11px] font-medium text-slate-100 border border-white/10 whitespace-nowrap">
            <span className="font-mono tabular-nums">
              S{sectionIndex + 1} · {widthPercent}%
            </span>
            {items.length > 0 && widthPercent > 18 && (
              <>
                <span aria-hidden="true" className="text-slate-400">
                  /
                </span>
                <span className="font-mono tabular-nums text-slate-300">
                  {currentIndex + 1} of {items.length}
                </span>
              </>
            )}
            {isPaused && <span className="text-amber-300 ml-1">Paused</span>}
          </div>

          <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            {onQuickTogglePause && (
              <button
                type="button"
                onClick={() => onQuickTogglePause(sectionIndex)}
                aria-label={`${settings.isPaused ? 'Resume' : 'Pause'} section ${sectionIndex + 1}`}
                className="p-1.5 rounded-md bg-slate-950/80 text-white hover:bg-blue-600 border border-white/10 transition-colors cursor-pointer"
              >
                {settings.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              </button>
            )}
            {items.length > 1 && (
              <button
                type="button"
                onClick={advanceToNext}
                aria-label={`Next item in section ${sectionIndex + 1}`}
                className="p-1.5 rounded-md bg-slate-950/80 text-white hover:bg-blue-600 border border-white/10 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            {onSelectSectionForEdit && (
              <button
                type="button"
                onClick={() => onSelectSectionForEdit(sectionIndex)}
                aria-label={`Manage section ${sectionIndex + 1}`}
                className="p-1.5 rounded-md bg-slate-950/80 text-white hover:bg-blue-600 border border-white/10 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
