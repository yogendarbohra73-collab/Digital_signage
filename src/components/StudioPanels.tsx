import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Check,
  Clock,
  Copy,
  Eye,
  Film,
  Image as ImageIcon,
  LogOut,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Tv,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type {
  Announcement,
  AuthUser,
  Device,
  LayoutPresetId,
  MediaItem,
  PlaylistSchedule,
  PlaylistSlot,
  SectionSettings,
  TextStyleConfig,
  TvManifest,
} from '../types/signage';
import { api, ApiError } from '../utils/api';
import {
  DEFAULT_TEXT_CONFIG,
  LAYOUT_PRESETS,
  detectLayoutPreset,
  formatDuration,
  formatRelativeTime,
  normalizeSectionWidths,
} from '../utils/signageLogic';
import { TextSlideCanvas } from './SectionPlayer';

// ============================================================================
// 1. Layout & Display Settings Panel
// ============================================================================

export function LayoutSettingsPanel({
  token,
  device,
  onDeviceUpdated,
}: {
  token: string;
  device: Device;
  onDeviceUpdated: (device: Device) => void;
}) {
  const [customWidths, setCustomWidths] = useState<[number, number, number]>([
    device.sectionWidths[0] ?? 45,
    device.sectionWidths[1] ?? 45,
    device.sectionWidths[2] ?? 10,
  ]);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setCustomWidths([
      device.sectionWidths[0] ?? 45,
      device.sectionWidths[1] ?? 45,
      device.sectionWidths[2] ?? 10,
    ]);
  }, [device.id, device.sectionWidths]);

  async function applyLayout(preset: LayoutPresetId, widths: [number, number, number]) {
    setSaving(true);
    setStatusMsg(null);
    try {
      const normalized = normalizeSectionWidths(widths);
      const res = await api.updateDevice(token, device.id, {
        layoutPreset: preset === 'custom' ? detectLayoutPreset(normalized) : preset,
        sectionWidths: normalized,
      });
      onDeviceUpdated(res.device);
      setStatusMsg('Layout updated and pushed to display.');
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Could not save layout.');
    } finally {
      setSaving(false);
    }
  }

  async function updateDisplayOption(patch: Partial<Device>) {
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await api.updateDevice(token, device.id, patch);
      onDeviceUpdated(res.device);
      setStatusMsg('Display settings saved.');
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : 'Could not update settings.');
    } finally {
      setSaving(false);
    }
  }

  const widthSum = customWidths[0] + customWidths[1] + customWidths[2];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Predefined Screen Layouts
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Select a layout division to update the display stage immediately.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {LAYOUT_PRESETS.map((preset) => {
            const active = device.layoutPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={saving}
                onClick={() => applyLayout(preset.id, preset.widths)}
                className={`text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                  active
                    ? 'border-blue-600 bg-blue-50/60'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold text-slate-900 font-mono tabular-nums">
                    {preset.label}
                  </span>
                  {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                </div>
                <div className="flex h-4 w-full rounded overflow-hidden gap-0.5 bg-slate-100 p-0.5">
                  {preset.widths.map(
                    (w, i) =>
                      w > 0 && (
                        <div
                          key={i}
                          style={{ width: `${w}%` }}
                          className={`h-full rounded-[2px] ${
                            active ? 'bg-blue-600/80' : 'bg-slate-400/70'
                          }`}
                        />
                      )
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-snug">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Section Width Controls */}
      <div className="pt-5 border-t border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Custom Section Widths
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Set 0% on a section to hide it. Values normalize to 100%.
            </p>
          </div>
          <span
            className={`font-mono text-xs tabular-nums font-medium ${
              widthSum === 100 ? 'text-emerald-600' : 'text-amber-600'
            }`}
          >
            Total: {widthSum}%
          </span>
        </div>

        <div className="grid grid-cols-3 gap-3">
          {([0, 1, 2] as const).map((idx) => (
            <div key={idx}>
              <label
                htmlFor={`custom-width-${idx}`}
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Section {idx + 1} (%)
              </label>
              <input
                id={`custom-width-${idx}`}
                type="number"
                min={0}
                max={100}
                value={customWidths[idx]}
                onChange={(e) => {
                  const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                  const next: [number, number, number] = [...customWidths] as [
                    number,
                    number,
                    number,
                  ];
                  next[idx] = val;
                  setCustomWidths(next);
                }}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          ))}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => applyLayout('custom', customWidths)}
          className="w-full rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
        >
          Apply Custom Widths
        </button>
      </div>

      {/* Display Settings */}
      <div className="pt-5 border-t border-slate-200 space-y-4">
        <h3 className="font-display text-sm font-semibold text-slate-900">Display Preferences</h3>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="display-orientation"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Orientation
            </label>
            <select
              id="display-orientation"
              value={device.orientation}
              onChange={(e) =>
                updateDisplayOption({
                  orientation: e.target.value === 'portrait' ? 'portrait' : 'landscape',
                })
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="landscape">Landscape (16:9)</option>
              <option value="portrait">Portrait (9:16)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="display-resolution"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Target Resolution
            </label>
            <select
              id="display-resolution"
              value={device.resolution}
              onChange={(e) =>
                updateDisplayOption({
                  resolution: e.target.value === '1080p' ? '1080p' : '4K',
                })
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="4K">4K Ultra HD (3840×2160)</option>
              <option value="1080p">Full HD (1920×1080)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="display-transition"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Slide Transition
            </label>
            <select
              id="display-transition"
              value={device.transitionStyle}
              onChange={(e) =>
                updateDisplayOption({
                  transitionStyle: e.target.value as Device['transitionStyle'],
                })
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="fade">Crossfade</option>
              <option value="slide">Smooth Slide</option>
              <option value="none">Instant Cut</option>
            </select>
          </div>

          <div className="flex items-end">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={device.showClock}
                onChange={(e) => updateDisplayOption({ showClock: e.target.checked })}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Show corner clock</span>
            </label>
          </div>
        </div>
      </div>

      {statusMsg && (
        <p role="status" className="text-xs font-medium text-blue-700 bg-blue-50 rounded-md px-3 py-2">
          {statusMsg}
        </p>
      )}
    </div>
  );
}

// ============================================================================
// 2. Section Media & Playlist Manager Panel
// ============================================================================

export function MediaManagerPanel({
  token,
  manifest,
  selectedSection,
  onSelectSection,
  onRefreshWorkspace,
}: {
  token: string;
  manifest: TvManifest;
  selectedSection: 0 | 1 | 2;
  onSelectSection: (idx: 0 | 1 | 2) => void;
  onRefreshWorkspace: () => Promise<void>;
}) {
  const [slot, setSlot] = useState<PlaylistSlot>('default');
  const [uploadDuration, setUploadDuration] = useState(10);
  const [uploadFit, setUploadFit] = useState<'cover' | 'contain'>('cover');
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showTextComposer, setShowTextComposer] = useState(false);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [textTitle, setTextTitle] = useState('');
  const [textDuration, setTextDuration] = useState(10);
  const [textConfig, setTextConfig] = useState<TextStyleConfig>(DEFAULT_TEXT_CONFIG);
  const [previewItem, setPreviewItem] = useState<MediaItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const sectionSettings = manifest.sectionSettings.find(
    (s) => s.sectionIndex === selectedSection
  ) ?? {
    deviceId: manifest.device.id,
    sectionIndex: selectedSection,
    isPaused: false,
    loopPlaylist: true,
    defaultImageDuration: 8,
    autoplayVideo: true,
    mutedVideo: true,
    volume: 0.8,
  };

  const playlistItems = manifest.mediaItems
    .filter((m) => m.sectionIndex === selectedSection && m.playlistSlot === slot)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    setFeedback(null);

    try {
      let uploadedCount = 0;
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('deviceId', manifest.device.id);
        fd.append('sectionIndex', String(selectedSection));
        fd.append('playlistSlot', slot);
        fd.append('durationSec', file.type.startsWith('video/') ? '0' : String(uploadDuration));
        fd.append('fitMode', uploadFit);
        await api.uploadSectionMedia(token, fd);
        uploadedCount += 1;
      }
      await onRefreshWorkspace();
      setFeedback(`Uploaded ${uploadedCount} file${uploadedCount > 1 ? 's' : ''} to Section ${selectedSection + 1}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSaveTextSlide(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!textConfig.content.trim()) {
      setError('Enter text content before saving.');
      return;
    }

    try {
      if (editingTextId) {
        await api.updateMedia(token, editingTextId, {
          title: textTitle.trim() || 'Text Slide',
          durationSec: textDuration,
          textConfig,
        });
        setFeedback('Text slide updated.');
      } else {
        await api.createTextMedia(token, {
          deviceId: manifest.device.id,
          sectionIndex: selectedSection,
          playlistSlot: slot,
          title: textTitle.trim() || 'Text Slide',
          durationSec: textDuration,
          textConfig,
        });
        setFeedback(`Added text slide to Section ${selectedSection + 1}.`);
      }
      setShowTextComposer(false);
      setEditingTextId(null);
      setTextTitle('');
      setTextConfig(DEFAULT_TEXT_CONFIG);
      await onRefreshWorkspace();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save text slide.');
    }
  }

  async function updateSectionOption(patch: Partial<SectionSettings>) {
    try {
      await api.updateSectionSettings(token, manifest.device.id, selectedSection, patch);
      await onRefreshWorkspace();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update section controls.');
    }
  }

  async function handleMoveOrder(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= playlistItems.length) return;
    const reordered = [...playlistItems];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    await api.reorderMedia(
      token,
      manifest.device.id,
      reordered.map((item) => item.id)
    );
    await onRefreshWorkspace();
  }

  async function handleMoveToSection(item: MediaItem, targetSection: 0 | 1 | 2) {
    if (targetSection === item.sectionIndex) return;
    await api.moveMedia(token, item.id, targetSection, slot);
    await onRefreshWorkspace();
    setFeedback(`Moved "${item.title}" to Section ${targetSection + 1}.`);
  }

  async function handleDeleteItem(item: MediaItem) {
    await api.deleteMedia(token, item.id);
    await onRefreshWorkspace();
    setFeedback(`Removed "${item.title}".`);
  }

  function openEditText(item: MediaItem) {
    setEditingTextId(item.id);
    setTextTitle(item.title);
    setTextDuration(item.durationSec || 10);
    setTextConfig(item.textConfig || DEFAULT_TEXT_CONFIG);
    setShowTextComposer(true);
  }

  return (
    <div className="space-y-5">
      {/* Section Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
        {([0, 1, 2] as const).map((idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectSection(idx)}
            className={`flex-1 py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              selectedSection === idx
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Section {idx + 1} ({manifest.device.sectionWidths[idx] ?? 0}%)
          </button>
        ))}
      </div>

      {/* Playlist Schedule Slot Selector */}
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="playlist-slot-select" className="text-xs font-medium text-slate-600">
          Playlist Slot
        </label>
        <select
          id="playlist-slot-select"
          value={slot}
          onChange={(e) => setSlot(e.target.value as PlaylistSlot)}
          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
        >
          <option value="default">Default (Always Active)</option>
          <option value="morning">Morning Playlist (6 AM – 12 PM)</option>
          <option value="afternoon">Afternoon Playlist (12 PM – 5 PM)</option>
          <option value="evening">Evening Playlist (5 PM – 10 PM)</option>
        </select>
      </div>

      {/* Independent Section Playback Controls */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">
            Section {selectedSection + 1} Playback
          </span>
          <button
            type="button"
            onClick={() => updateSectionOption({ isPaused: !sectionSettings.isPaused })}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
              sectionSettings.isPaused
                ? 'bg-blue-600 text-white hover:bg-blue-700'
                : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-100'
            }`}
          >
            {sectionSettings.isPaused ? (
              <>
                <Play className="w-3 h-3" />
                <span>Resume</span>
              </>
            ) : (
              <>
                <Pause className="w-3 h-3" />
                <span>Pause</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={sectionSettings.loopPlaylist}
              onChange={(e) => updateSectionOption({ loopPlaylist: e.target.checked })}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Loop playlist</span>
          </label>
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={sectionSettings.autoplayVideo}
              onChange={(e) => updateSectionOption({ autoplayVideo: e.target.checked })}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Autoplay video</span>
          </label>
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={sectionSettings.mutedVideo}
              onChange={(e) => updateSectionOption({ mutedVideo: e.target.checked })}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Mute videos</span>
          </label>
          <div className="flex items-center gap-1.5">
            <label htmlFor="sec-default-dur" className="text-slate-600 whitespace-nowrap">
              Slide (s)
            </label>
            <input
              id="sec-default-dur"
              type="number"
              min={2}
              max={300}
              value={sectionSettings.defaultImageDuration}
              onChange={(e) =>
                updateSectionOption({
                  defaultImageDuration: Math.max(2, Number(e.target.value) || 8),
                })
              }
              className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-xs tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Upload & Create Actions */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/ogg,video/quicktime"
            onChange={handleFileUpload}
            className="hidden"
            id="section-media-file-input"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Uploading...' : 'Upload Image / Video'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingTextId(null);
              setTextTitle('');
              setTextConfig(DEFAULT_TEXT_CONFIG);
              setShowTextComposer((v) => !v);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Type className="w-3.5 h-3.5" />
            <span>Add Text</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500">
          <span>JPG, PNG, GIF, WebP, MP4, WebM</span>
          <div className="flex items-center gap-2">
            <label htmlFor="upload-duration-sec" className="whitespace-nowrap">
              Duration:
            </label>
            <select
              id="upload-duration-sec"
              value={uploadDuration}
              onChange={(e) => setUploadDuration(Number(e.target.value))}
              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
            >
              <option value={5}>5s</option>
              <option value={10}>10s</option>
              <option value={15}>15s</option>
              <option value={30}>30s</option>
            </select>
            <select
              aria-label="Image fit mode"
              value={uploadFit}
              onChange={(e) => setUploadFit(e.target.value as 'cover' | 'contain')}
              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-700"
            >
              <option value="cover">Fill</option>
              <option value="contain">Fit</option>
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div role="status" className="rounded-md bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-700">
          {feedback}
        </div>
      )}

      {/* Rich Text Slide Composer */}
      {showTextComposer && (
        <form
          onSubmit={handleSaveTextSlide}
          className="rounded-lg border border-slate-300 bg-white p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-slate-900">
              {editingTextId ? 'Edit Text Slide' : 'Create Text Slide'}
            </h4>
            <button
              type="button"
              onClick={() => setShowTextComposer(false)}
              aria-label="Close text editor"
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <input
            type="text"
            aria-label="Slide title"
            placeholder="Slide title (e.g. Daily Schedule)"
            value={textTitle}
            onChange={(e) => setTextTitle(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />

          <textarea
            rows={3}
            aria-label="Display text content"
            placeholder="Type or paste announcement text..."
            value={textConfig.content}
            onChange={(e) => setTextConfig({ ...textConfig, content: e.target.value })}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />

          {/* Live Text Preview */}
          <div className="h-24 w-full rounded-md overflow-hidden border border-slate-200">
            <TextSlideCanvas config={textConfig} compact />
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Font Style</label>
              <select
                value={textConfig.fontFamily}
                onChange={(e) =>
                  setTextConfig({
                    ...textConfig,
                    fontFamily: e.target.value as TextStyleConfig['fontFamily'],
                  })
                }
                className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="display">Display Sans</option>
                <option value="sans">Clean Sans</option>
                <option value="serif">Editorial Serif</option>
                <option value="mono">Monospace</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Alignment</label>
              <select
                value={textConfig.textAlign}
                onChange={(e) =>
                  setTextConfig({
                    ...textConfig,
                    textAlign: e.target.value as TextStyleConfig['textAlign'],
                  })
                }
                className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="left">Left</option>
                <option value="center">Center</option>
                <option value="right">Right</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Size (px)</label>
              <input
                type="number"
                min={14}
                max={96}
                value={textConfig.fontSize}
                onChange={(e) =>
                  setTextConfig({ ...textConfig, fontSize: Number(e.target.value) || 28 })
                }
                className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Duration (s)</label>
              <input
                type="number"
                min={3}
                max={300}
                value={textDuration}
                onChange={(e) => setTextDuration(Math.max(3, Number(e.target.value) || 10))}
                className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Text Color</label>
              <input
                type="color"
                value={textConfig.color}
                onChange={(e) => setTextConfig({ ...textConfig, color: e.target.value })}
                className="w-full h-7 rounded border border-slate-300 cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Background</label>
              <input
                type="color"
                value={textConfig.backgroundColor}
                onChange={(e) =>
                  setTextConfig({ ...textConfig, backgroundColor: e.target.value })
                }
                className="w-full h-7 rounded border border-slate-300 cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Motion / Scroll</label>
              <select
                value={textConfig.scrollMode}
                onChange={(e) =>
                  setTextConfig({
                    ...textConfig,
                    scrollMode: e.target.value as TextStyleConfig['scrollMode'],
                  })
                }
                className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="none">Static</option>
                <option value="horizontal">Horizontal Ticker</option>
                <option value="vertical">Vertical Scroll</option>
                <option value="rotate">Auto-Rotate Lines</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-600 mb-1">Scroll Speed (1–10)</label>
              <input
                type="number"
                min={1}
                max={10}
                value={textConfig.scrollSpeed}
                onChange={(e) =>
                  setTextConfig({
                    ...textConfig,
                    scrollSpeed: Math.max(1, Math.min(10, Number(e.target.value) || 4)),
                  })
                }
                className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-md bg-blue-600 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            {editingTextId ? 'Save Changes' : 'Add Text to Playlist'}
          </button>
        </form>
      )}

      {/* Playlist Items List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span className="font-semibold text-slate-800">
            Playlist Queue ({playlistItems.length})
          </span>
          <span className="capitalize">{slot} slot</span>
        </div>

        {playlistItems.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500">
            No items in Section {selectedSection + 1} ({slot} slot). Upload an image/video or add text above.
          </div>
        ) : (
          <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
            {playlistItems.map((item, idx) => (
              <li key={item.id} className="p-2.5 space-y-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-11 h-8 rounded bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center">
                    {item.type === 'image' && item.url ? (
                      <img
                        src={item.url}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : item.type === 'video' ? (
                      <Film className="w-4 h-4 text-slate-300" />
                    ) : (
                      <Type className="w-4 h-4 text-slate-300" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 truncate">{item.title}</p>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {item.type} · {formatDuration(item.durationSec)}
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMoveOrder(idx, -1)}
                      aria-label={`Move ${item.title} up`}
                      className="p-1 text-slate-400 hover:text-slate-800 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === playlistItems.length - 1}
                      onClick={() => handleMoveOrder(idx, 1)}
                      aria-label={`Move ${item.title} down`}
                      className="p-1 text-slate-400 hover:text-slate-800 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      aria-label={`Preview ${item.title}`}
                      className="p-1 text-slate-400 hover:text-blue-600 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteItem(item)}
                      aria-label={`Remove ${item.title}`}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Quick Item Controls: Duration, Move Between Sections, Edit Text */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <label className="text-slate-500">Dur:</label>
                    <select
                      aria-label={`Duration for ${item.title}`}
                      value={item.durationSec}
                      onChange={async (e) => {
                        await api.updateMedia(token, item.id, {
                          durationSec: Number(e.target.value),
                        });
                        await onRefreshWorkspace();
                      }}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px]"
                    >
                      {item.type === 'video' && <option value={0}>Full video</option>}
                      <option value={5}>5s</option>
                      <option value={8}>8s</option>
                      <option value={10}>10s</option>
                      <option value={15}>15s</option>
                      <option value={30}>30s</option>
                      <option value={60}>60s</option>
                    </select>

                    {item.type === 'text' && (
                      <button
                        type="button"
                        onClick={() => openEditText(item)}
                        className="text-blue-600 hover:underline font-medium cursor-pointer"
                      >
                        Edit text
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1 text-slate-500">
                    <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />
                    <select
                      aria-label={`Move ${item.title} to section`}
                      value={item.sectionIndex}
                      onChange={(e) =>
                        handleMoveToSection(item, Number(e.target.value) as 0 | 1 | 2)
                      }
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-700"
                    >
                      <option value={0}>Section 1</option>
                      <option value={1}>Section 2</option>
                      <option value={2}>Section 3</option>
                    </select>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Preview Modal */}
      {previewItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewItem.title}`}
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-6"
        >
          <div className="w-full max-w-2xl rounded-xl bg-white overflow-hidden shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">{previewItem.title}</h4>
                <p className="text-xs text-slate-500">
                  Section {previewItem.sectionIndex + 1} · {previewItem.type} ·{' '}
                  {formatDuration(previewItem.durationSec)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="Close preview"
                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              {previewItem.type === 'image' && previewItem.url ? (
                <img
                  src={previewItem.url}
                  alt={previewItem.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : previewItem.type === 'video' && previewItem.url ? (
                <video
                  src={previewItem.url}
                  controls
                  autoPlay
                  className="w-full h-full object-contain"
                />
              ) : (
                <TextSlideCanvas config={previewItem.textConfig || DEFAULT_TEXT_CONFIG} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 3. Announcements & Time-of-Day Schedules Panel
// ============================================================================

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function AnnouncementsSchedulesView({
  token,
  manifest,
  devices,
  onRefreshWorkspace,
}: {
  token: string;
  manifest: TvManifest;
  devices: Device[];
  onRefreshWorkspace: () => Promise<void>;
}) {
  // Announcement form state
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annMode, setAnnMode] = useState<'ticker' | 'fixed'>('ticker');
  const [annDeviceId, setAnnDeviceId] = useState<string>('all');
  const [annSectionIndex, setAnnSectionIndex] = useState<-1 | 0 | 1 | 2>(-1);
  const [annFontSize, setAnnFontSize] = useState(18);
  const [annTextColor, setAnnTextColor] = useState('#FFFFFF');
  const [annBgColor, setAnnBgColor] = useState('#0F172A');
  const [annSpeed, setAnnSpeed] = useState(5);
  const [annStartAt, setAnnStartAt] = useState('');
  const [annEndAt, setAnnEndAt] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Schedule form state
  const [schedName, setSchedName] = useState('');
  const [schedSlot, setSchedSlot] = useState<PlaylistSlot>('morning');
  const [schedStart, setSchedStart] = useState('06:00');
  const [schedEnd, setSchedEnd] = useState('12:00');
  const [schedDays, setSchedDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);

  async function handleCreateAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!annMessage.trim()) return;
    await api.createAnnouncement(token, {
      title: annTitle.trim() || 'Live Announcement',
      message: annMessage.trim(),
      mode: annMode,
      deviceId: annDeviceId,
      sectionIndex: annSectionIndex,
      fontSize: annFontSize,
      textColor: annTextColor,
      bgColor: annBgColor,
      scrollSpeed: annSpeed,
      startAt: annStartAt ? new Date(annStartAt).toISOString() : null,
      endAt: annEndAt ? new Date(annEndAt).toISOString() : null,
    });
    setAnnTitle('');
    setAnnMessage('');
    setAnnStartAt('');
    setAnnEndAt('');
    setStatusMsg('Announcement published to display.');
    await onRefreshWorkspace();
  }

  async function handleCreateSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!schedName.trim()) return;
    await api.createSchedule(token, {
      deviceId: manifest.device.id,
      name: schedName.trim(),
      playlistSlot: schedSlot,
      startTime: schedStart,
      endTime: schedEnd,
      daysOfWeek: schedDays,
    });
    setSchedName('');
    setStatusMsg('Playlist schedule added.');
    await onRefreshWorkspace();
  }

  function toggleDay(day: number) {
    setSchedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort()
    );
  }

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Announcements & Schedules
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Configure scrolling tickers, fixed notices, and automatic time-of-day playlists for{' '}
            <span className="font-medium text-slate-800">{manifest.device.name}</span>.
          </p>
        </div>
        {statusMsg && (
          <p role="status" className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-1.5">
            {statusMsg}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Left Column: Announcements */}
        <div className="space-y-5">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Live & Scheduled Announcements
          </h2>

          <form
            onSubmit={handleCreateAnnouncement}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ann-title" className="block text-xs font-medium text-slate-700 mb-1">
                  Title
                </label>
                <input
                  id="ann-title"
                  type="text"
                  placeholder="e.g. Afternoon Update"
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ann-mode" className="block text-xs font-medium text-slate-700 mb-1">
                  Display Mode
                </label>
                <select
                  id="ann-mode"
                  value={annMode}
                  onChange={(e) => setAnnMode(e.target.value as 'ticker' | 'fixed')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  <option value="ticker">Scrolling Ticker</option>
                  <option value="fixed">Fixed Banner</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="ann-message" className="block text-xs font-medium text-slate-700 mb-1">
                Announcement Text
              </label>
              <textarea
                id="ann-message"
                rows={2}
                required
                placeholder="Enter announcement message to push instantly..."
                value={annMessage}
                onChange={(e) => setAnnMessage(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ann-device" className="block text-xs font-medium text-slate-700 mb-1">
                  Target Display
                </label>
                <select
                  id="ann-device"
                  value={annDeviceId}
                  onChange={(e) => setAnnDeviceId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="all">All TV Displays</option>
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="ann-section" className="block text-xs font-medium text-slate-700 mb-1">
                  Placement
                </label>
                <select
                  id="ann-section"
                  value={annSectionIndex}
                  onChange={(e) => setAnnSectionIndex(Number(e.target.value) as -1 | 0 | 1 | 2)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value={-1}>Full-Width Bottom Ticker</option>
                  <option value={0}>Section 1 Overlay</option>
                  <option value={1}>Section 2 Overlay</option>
                  <option value={2}>Section 3 Overlay</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Size (px)</label>
                <input
                  type="number"
                  min={12}
                  max={48}
                  value={annFontSize}
                  onChange={(e) => setAnnFontSize(Number(e.target.value) || 18)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Speed</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={annSpeed}
                  onChange={(e) => setAnnSpeed(Number(e.target.value) || 5)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Text</label>
                <input
                  type="color"
                  value={annTextColor}
                  onChange={(e) => setAnnTextColor(e.target.value)}
                  className="w-full h-8 rounded border border-slate-300 cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Bar BG</label>
                <input
                  type="color"
                  value={annBgColor}
                  onChange={(e) => setAnnBgColor(e.target.value)}
                  className="w-full h-8 rounded border border-slate-300 cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ann-start" className="block text-[11px] text-slate-600 mb-1">
                  Start Date/Time (optional)
                </label>
                <input
                  id="ann-start"
                  type="datetime-local"
                  value={annStartAt}
                  onChange={(e) => setAnnStartAt(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="ann-end" className="block text-[11px] text-slate-600 mb-1">
                  End Date/Time (optional)
                </label>
                <input
                  id="ann-end"
                  type="datetime-local"
                  value={annEndAt}
                  onChange={(e) => setAnnEndAt(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              Publish Announcement
            </button>
          </form>

          {/* Active Announcements List */}
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white">
            {manifest.announcements.length === 0 ? (
              <p className="p-5 text-xs text-slate-500 text-center">No announcements configured.</p>
            ) : (
              manifest.announcements.map((ann: Announcement) => (
                <div key={ann.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900">{ann.title}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">
                        {ann.mode === 'ticker' ? 'Scrolling' : 'Fixed'}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">
                        {ann.sectionIndex === -1
                          ? 'Full bar'
                          : `Section ${ann.sectionIndex + 1}`}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 line-clamp-2">{ann.message}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        await api.updateAnnouncement(token, ann.id, { isActive: !ann.isActive });
                        await onRefreshWorkspace();
                      }}
                      className={`text-xs font-medium px-2.5 py-1 rounded border cursor-pointer ${
                        ann.isActive
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-slate-50 text-slate-500'
                      }`}
                    >
                      {ann.isActive ? 'Active' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete announcement ${ann.title}`}
                      onClick={async () => {
                        await api.deleteAnnouncement(token, ann.id);
                        await onRefreshWorkspace();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Column: Time-of-Day Playlist Schedules */}
        <div className="space-y-5">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Time-of-Day Playlist Schedules
          </h2>

          <form
            onSubmit={handleCreateSchedule}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="sched-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Schedule Name
                </label>
                <input
                  id="sched-name"
                  type="text"
                  required
                  placeholder="e.g. Weekend Brunch"
                  value={schedName}
                  onChange={(e) => setSchedName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="sched-slot" className="block text-xs font-medium text-slate-700 mb-1">
                  Playlist Slot
                </label>
                <select
                  id="sched-slot"
                  value={schedSlot}
                  onChange={(e) => setSchedSlot(e.target.value as PlaylistSlot)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="morning">Morning Playlist</option>
                  <option value="afternoon">Afternoon Playlist</option>
                  <option value="evening">Evening Playlist</option>
                  <option value="default">Default Playlist</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sched-start" className="block text-xs font-medium text-slate-700 mb-1">
                  Start Time
                </label>
                <input
                  id="sched-start"
                  type="time"
                  value={schedStart}
                  onChange={(e) => setSchedStart(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="sched-end" className="block text-xs font-medium text-slate-700 mb-1">
                  End Time
                </label>
                <input
                  id="sched-end"
                  type="time"
                  value={schedEnd}
                  onChange={(e) => setSchedEnd(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">Active Days</span>
              <div className="flex flex-wrap gap-1.5">
                {DAY_LABELS.map((label, dayIdx) => {
                  const active = schedDays.includes(dayIdx);
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => toggleDay(dayIdx)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-300 hover:border-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Add Schedule Rule
            </button>
          </form>

          {/* Configured Schedules */}
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white">
            {manifest.schedules.map((sched: PlaylistSchedule) => (
              <div key={sched.id} className="p-4 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Clock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    <span>{sched.name}</span>
                  </div>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {sched.startTime} – {sched.endTime} · {sched.playlistSlot} slot
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await api.updateSchedule(token, sched.id, { isEnabled: !sched.isEnabled });
                      await onRefreshWorkspace();
                    }}
                    className={`text-xs font-medium px-2.5 py-1 rounded border cursor-pointer ${
                      sched.isEnabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    {sched.isEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete schedule ${sched.name}`}
                    onClick={async () => {
                      await api.deleteSchedule(token, sched.id);
                      await onRefreshWorkspace();
                    }}
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 4. Connected Displays & Account Settings View
// ============================================================================

export function DisplaysAccountView({
  token,
  user,
  devices,
  selectedDeviceId,
  onSelectDevice,
  onDevicesChanged,
  onUserUpdated,
  onLogout,
  onLaunchTv,
}: {
  token: string;
  user: AuthUser;
  devices: Device[];
  selectedDeviceId: string;
  onSelectDevice: (id: string) => void;
  onDevicesChanged: () => Promise<void>;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => void;
  onLaunchTv: (pairingCode: string) => void;
}) {
  const [newName, setNewName] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newOrientation, setNewOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deviceMsg, setDeviceMsg] = useState<string | null>(null);

  // Account settings state
  const [displayName, setDisplayName] = useState(user.displayName);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [accountMsg, setAccountMsg] = useState<string | null>(null);
  const [accountErr, setAccountErr] = useState<string | null>(null);

  async function handleCreateDevice(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    await api.createDevice(token, {
      name: newName.trim(),
      location: newLocation.trim() || 'Display Zone',
      orientation: newOrientation,
    });
    setNewName('');
    setNewLocation('');
    setDeviceMsg('New TV display registered with pairing code.');
    await onDevicesChanged();
  }

  async function handleCopyPairing(code: string, id: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // clipboard fallback ignored
    }
  }

  async function handleUpdateAccount(e: React.FormEvent) {
    e.preventDefault();
    setAccountErr(null);
    setAccountMsg(null);
    try {
      const res = await api.updatePassword(token, {
        displayName: displayName.trim(),
        currentPassword: currentPassword || undefined,
        newPassword: newPassword || undefined,
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setAccountMsg('Account settings updated.');
    } catch (err) {
      setAccountErr(err instanceof ApiError ? err.message : 'Could not update account.');
    }
  }

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-8">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Connected Displays & Account
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Pair lobby monitors using secure 6-character codes, control playback remotely, and manage administrator credentials.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* TV Displays Fleet */}
        <div className="lg:col-span-2 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              TV Displays ({devices.length})
            </h2>
            {deviceMsg && (
              <span role="status" className="text-xs font-medium text-emerald-700">
                {deviceMsg}
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white">
            {devices.map((dev) => {
              const isSelected = dev.id === selectedDeviceId;
              return (
                <div key={dev.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Monitor className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                      <span className="font-semibold text-sm text-slate-900">{dev.name}</span>
                      {isSelected && (
                        <span className="text-[11px] font-medium text-blue-600">· Active in Studio</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span>{dev.location}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{dev.layoutPreset}</span>
                      <span aria-hidden="true">·</span>
                      <span className={dev.isOnline ? 'text-emerald-600 font-medium' : 'text-slate-500'}>
                        {dev.isOnline ? 'Online (Live WS)' : 'Offline'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Last sync: {formatRelativeTime(dev.lastSyncAt)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1">
                      <span className="text-[11px] text-slate-500">Code</span>
                      <span className="font-mono text-xs font-semibold tracking-wider text-slate-900">
                        {dev.pairingCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyPairing(dev.pairingCode, dev.id)}
                        aria-label={`Copy pairing code for ${dev.name}`}
                        className="text-slate-400 hover:text-slate-800 cursor-pointer"
                      >
                        {copiedId === dev.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        await api.rotatePairingCode(token, dev.id, false);
                        await onDevicesChanged();
                        setDeviceMsg(`Rotated pairing code for ${dev.name}.`);
                      }}
                      aria-label={`Rotate pairing code for ${dev.name}`}
                      className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                      title="Generate new pairing code"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        await api.updateDevice(token, dev.id, { isPaused: !dev.isPaused });
                        await onDevicesChanged();
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      {dev.isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                      <span>{dev.isPaused ? 'Resume' : 'Pause'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onLaunchTv(dev.pairingCode)}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <Tv className="w-3.5 h-3.5" />
                      <span>Open TV</span>
                    </button>

                    {!isSelected && (
                      <button
                        type="button"
                        onClick={() => onSelectDevice(dev.id)}
                        className="text-xs font-medium text-blue-600 hover:underline px-1 cursor-pointer"
                      >
                        Manage
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Add New Display Form */}
          <form
            onSubmit={handleCreateDevice}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">Register New TV Display</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                aria-label="New display name"
                placeholder="Display name (e.g. Reception Wall)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
              <input
                type="text"
                aria-label="Display location"
                placeholder="Location (e.g. Floor 3 East)"
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
              <select
                aria-label="New display orientation"
                value={newOrientation}
                onChange={(e) => setNewOrientation(e.target.value as 'landscape' | 'portrait')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="landscape">Landscape</option>
                <option value="portrait">Portrait</option>
              </select>
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Display</span>
            </button>
          </form>
        </div>

        {/* Account Settings Column */}
        <div className="space-y-5">
          <h2 className="font-display text-base font-semibold text-slate-900">Account Settings</h2>
          <form
            onSubmit={handleUpdateAccount}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="text-xs text-slate-500 pb-3 border-b border-slate-100">
              Signed in as <span className="font-mono font-semibold text-slate-900">{user.userId}</span>
            </div>

            <div>
              <label htmlFor="acct-name" className="block text-xs font-medium text-slate-700 mb-1">
                Display Name
              </label>
              <input
                id="acct-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="acct-cur-pw" className="block text-xs font-medium text-slate-700 mb-1">
                Current Password (to change password)
              </label>
              <input
                id="acct-cur-pw"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="acct-new-pw" className="block text-xs font-medium text-slate-700 mb-1">
                New Password (min 8 chars)
              </label>
              <input
                id="acct-new-pw"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>

            {accountErr && (
              <p role="alert" className="text-xs text-red-600">
                {accountErr}
              </p>
            )}
            {accountMsg && (
              <p role="status" className="text-xs text-emerald-700">
                {accountMsg}
              </p>
            )}

            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              Save Account Settings
            </button>
          </form>

          <button
            type="button"
            onClick={onLogout}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-red-200 bg-white px-4 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out of ScreenCraft</span>
          </button>
        </div>
      </div>
    </div>
  );
}
