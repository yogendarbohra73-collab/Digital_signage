import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type {
  AdPlacement,
  AdReportRow,
  Advertisement,
  Device,
  MediaType,
  TextStyleConfig,
} from '../types/signage';
import { api, ApiError } from '../utils/api';
import { DEFAULT_TEXT_CONFIG, formatRelativeTime } from '../utils/signageLogic';
import { TextSlideCanvas } from './SectionPlayer';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const PLACEMENT_LABELS: Record<AdPlacement, string> = {
  fullscreen: 'Full Screen Takeover',
  'section-0': 'Section 1',
  'section-1': 'Section 2',
  'section-2': 'Section 3',
  'playlist-interstitial': 'Between Regular Content',
};

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface AdsManagerProps {
  token: string;
  devices: Device[];
  ads: Advertisement[];
  reportRows: AdReportRow[];
  onRefreshAds: () => Promise<void>;
}

export function AdsManager({
  token,
  devices,
  ads,
  reportRows,
  onRefreshAds,
}: AdsManagerProps) {
  const [activeTab, setActiveTab] = useState<'campaigns' | 'reporting'>('campaigns');
  const [showComposer, setShowComposer] = useState(false);
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [previewAd, setPreviewAd] = useState<Advertisement | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Composer form fields
  const [name, setName] = useState('');
  const [type, setType] = useState<MediaType>('image');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string | null>(null);
  const [textConfig, setTextConfig] = useState<TextStyleConfig>({
    ...DEFAULT_TEXT_CONFIG,
    content: 'LIMITED-TIME OFFER\nEnjoy 25% off artisan espresso drinks before 11 AM',
  });
  const [placement, setPlacement] = useState<AdPlacement>('fullscreen');
  const [targetAll, setTargetAll] = useState(true);
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<string[]>([]);
  const [startAt, setStartAt] = useState(() =>
    toDatetimeLocalValue(new Date().toISOString())
  );
  const [endAt, setEndAt] = useState(() =>
    toDatetimeLocalValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString())
  );
  const [durationSec, setDurationSec] = useState(12);
  const [frequencyMinutes, setFrequencyMinutes] = useState(10);
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Map which ads are currently playing on which TVs (from live TV WebSocket heartbeats)
  const playingByAd = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const dev of devices) {
      for (const adId of dev.currentlyPlayingAds) {
        const list = map.get(adId) ?? [];
        list.push(dev.name);
        map.set(adId, list);
      }
    }
    return map;
  }, [devices]);

  function openNewComposer() {
    setEditingAdId(null);
    setName('');
    setType('image');
    setMediaUrl(null);
    setMimeType(null);
    setPlacement('fullscreen');
    setTargetAll(true);
    setSelectedDeviceIds(devices.map((d) => d.id));
    setStartAt(toDatetimeLocalValue(new Date().toISOString()));
    setEndAt(toDatetimeLocalValue(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()));
    setDurationSec(12);
    setFrequencyMinutes(10);
    setDaysOfWeek([0, 1, 2, 3, 4, 5, 6]);
    setErrorBanner(null);
    setShowComposer(true);
  }

  function openEditComposer(ad: Advertisement) {
    setEditingAdId(ad.id);
    setName(ad.name);
    setType(ad.type);
    setMediaUrl(ad.mediaUrl);
    setMimeType(ad.mimeType);
    setTextConfig(ad.textConfig || DEFAULT_TEXT_CONFIG);
    setPlacement(ad.placement);
    const isAll = ad.targetDeviceIds.includes('all');
    setTargetAll(isAll);
    setSelectedDeviceIds(isAll ? devices.map((d) => d.id) : ad.targetDeviceIds);
    setStartAt(toDatetimeLocalValue(ad.startAt));
    setEndAt(toDatetimeLocalValue(ad.endAt));
    setDurationSec(ad.durationSec);
    setFrequencyMinutes(ad.frequencyMinutes);
    setDaysOfWeek(ad.daysOfWeek);
    setErrorBanner(null);
    setShowComposer(true);
  }

  async function handleUploadAsset(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErrorBanner(null);
    try {
      const res = await api.uploadAdAsset(token, file);
      setMediaUrl(res.asset.url);
      setMimeType(res.asset.mimeType);
      setType(res.asset.type);
      if (!name.trim()) {
        setName(res.asset.originalName.replace(/\.[^/.]+$/, ''));
      }
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Asset upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSaveAd(publishNow: boolean) {
    setErrorBanner(null);
    setStatusBanner(null);

    if (!name.trim()) {
      setErrorBanner('Advertisement name is required.');
      return;
    }
    if (type !== 'text' && !mediaUrl) {
      setErrorBanner('Please upload an image or video file (or select a sample asset) before saving.');
      return;
    }
    if (type === 'text' && !textConfig.content.trim()) {
      setErrorBanner('Please enter text content for this advertisement.');
      return;
    }

    const targets = targetAll
      ? ['all']
      : selectedDeviceIds.length > 0
        ? selectedDeviceIds
        : ['all'];

    const payload = {
      name: name.trim(),
      type,
      mediaUrl: type === 'text' ? null : mediaUrl,
      mimeType: type === 'text' ? 'text/plain' : mimeType,
      textConfig: type === 'text' ? textConfig : null,
      placement,
      targetDeviceIds: targets,
      startAt: startAt ? new Date(startAt).toISOString() : new Date().toISOString(),
      endAt: endAt
        ? new Date(endAt).toISOString()
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      durationSec,
      frequencyMinutes,
      daysOfWeek: daysOfWeek.length > 0 ? daysOfWeek : [0, 1, 2, 3, 4, 5, 6],
      publishNow,
    };

    setSubmitting(true);
    try {
      if (editingAdId) {
        await api.updateAd(token, editingAdId, payload);
        if (publishNow) {
          const pub = await api.publishAd(token, editingAdId);
          setStatusBanner(pub.message);
        } else {
          setStatusBanner('Advertisement updated.');
        }
      } else {
        const res = await api.createAd(token, payload);
        if (publishNow) {
          setStatusBanner(
            res.notifiedDevices.length > 0
              ? `Published "${res.advertisement.name}" and synchronized with ${res.notifiedDevices.length} connected display(s).`
              : `Published "${res.advertisement.name}". Ready to sync automatically when target TVs connect.`
          );
        } else {
          setStatusBanner(`Saved "${res.advertisement.name}" as draft.`);
        }
      }
      setShowComposer(false);
      await onRefreshAds();
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Could not save advertisement.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePublish(ad: Advertisement) {
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await api.publishAd(token, ad.id);
      setStatusBanner(res.message);
      await onRefreshAds();
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Publish failed.');
    }
  }

  async function handlePauseResume(ad: Advertisement) {
    if (ad.status === 'published') {
      await api.pauseAd(token, ad.id);
      setStatusBanner(`Paused "${ad.name}" remotely.`);
    } else {
      await api.resumeAd(token, ad.id);
      setStatusBanner(`Resumed "${ad.name}" and synced with displays.`);
    }
    await onRefreshAds();
  }

  async function handleDelete(ad: Advertisement) {
    await api.deleteAd(token, ad.id);
    setStatusBanner(`Removed "${ad.name}" from all displays.`);
    await onRefreshAds();
  }

  function toggleDay(dayIdx: number) {
    setDaysOfWeek((prev) =>
      prev.includes(dayIdx) ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx].sort()
    );
  }

  function toggleTargetDevice(devId: string) {
    setSelectedDeviceIds((prev) =>
      prev.includes(devId) ? prev.filter((id) => id !== devId) : [...prev, devId]
    );
  }

  const totalPlaybacks = reportRows.reduce((sum, r) => sum + r.completedPlaybacks, 0);
  const publishedCount = ads.filter((a) => a.status === 'published').length;

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Remote Advertisement Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Upload, preview, schedule, and publish advertisements remotely with automatic TV caching and verified playback reporting.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('campaigns')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'campaigns'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Advertisements ({ads.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('reporting')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'reporting'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Playback Reporting
            </button>
          </div>

          <button
            type="button"
            onClick={openNewComposer}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Advertisement</span>
          </button>
        </div>
      </div>

      {/* Compact Metrics Strip (Unboxed, clean dividers) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs text-slate-500">Published Campaigns</p>
          <p className="font-display text-2xl font-bold text-slate-900 font-mono tabular-nums mt-0.5">
            {publishedCount}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Completed Playbacks</p>
          <p className="font-display text-2xl font-bold text-slate-900 font-mono tabular-nums mt-0.5">
            {totalPlaybacks}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Online TV Displays</p>
          <p className="font-display text-2xl font-bold text-slate-900 font-mono tabular-nums mt-0.5">
            {devices.filter((d) => d.isOnline).length} / {devices.length}
          </p>
        </div>
        <div className="flex items-end justify-start sm:justify-end">
          <button
            type="button"
            onClick={() => onRefreshAds()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Sync Status</span>
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{statusBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            aria-label="Dismiss notification"
            className="text-emerald-600 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
        >
          {errorBanner}
        </div>
      )}

      {/* Advertisement Composer Drawer / Card */}
      {showComposer && (
        <div className="rounded-xl border border-slate-300 bg-white p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-900">
              {editingAdId ? 'Update / Replace Advertisement' : 'Create & Schedule Advertisement'}
            </h2>
            <button
              type="button"
              onClick={() => setShowComposer(false)}
              aria-label="Close advertisement editor"
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Form Controls */}
            <div className="space-y-4">
              <div>
                <label htmlFor="ad-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Advertisement Name
                </label>
                <input
                  id="ad-name"
                  type="text"
                  placeholder="e.g. Summer Espresso Promotion"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ad-type" className="block text-xs font-medium text-slate-700 mb-1">
                    Creative Format
                  </label>
                  <select
                    id="ad-type"
                    value={type}
                    onChange={(e) => setType(e.target.value as MediaType)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="image">Image (JPG, PNG, WebP, GIF)</option>
                    <option value="video">Video (MP4, WebM, MOV)</option>
                    <option value="text">Styled Text Advertisement</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ad-placement" className="block text-xs font-medium text-slate-700 mb-1">
                    Screen Placement
                  </label>
                  <select
                    id="ad-placement"
                    value={placement}
                    onChange={(e) => setPlacement(e.target.value as AdPlacement)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="fullscreen">Full TV Screen</option>
                    <option value="section-0">Section 1</option>
                    <option value="section-1">Section 2</option>
                    <option value="section-2">Section 3</option>
                    <option value="playlist-interstitial">Between Regular Content</option>
                  </select>
                </div>
              </div>

              {type !== 'text' ? (
                <div className="space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/ogg,video/quicktime"
                    onChange={handleUploadAsset}
                    className="hidden"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploading ? 'Uploading...' : mediaUrl ? 'Replace Media File' : 'Upload Media File'}</span>
                    </button>
                    {type === 'image' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMediaUrl('/src/assets/images/signage_ev_ad_1797048044594.jpg');
                          setMimeType('image/jpeg');
                        }}
                        className="text-xs text-blue-600 hover:underline cursor-pointer"
                      >
                        Use Studio Sample Visual
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <textarea
                    rows={3}
                    aria-label="Advertisement text content"
                    value={textConfig.content}
                    onChange={(e) => setTextConfig({ ...textConfig, content: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Text Size</label>
                      <input
                        type="number"
                        min={16}
                        max={84}
                        value={textConfig.fontSize}
                        onChange={(e) =>
                          setTextConfig({ ...textConfig, fontSize: Number(e.target.value) || 32 })
                        }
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
                  </div>
                </div>
              )}

              {/* Scheduling & Frequency */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ad-start" className="block text-xs font-medium text-slate-700 mb-1">
                    Start Date & Time
                  </label>
                  <input
                    id="ad-start"
                    type="datetime-local"
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="ad-end" className="block text-xs font-medium text-slate-700 mb-1">
                    End Date & Time
                  </label>
                  <input
                    id="ad-end"
                    type="datetime-local"
                    value={endAt}
                    onChange={(e) => setEndAt(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ad-duration" className="block text-xs font-medium text-slate-700 mb-1">
                    Display Duration (sec)
                  </label>
                  <input
                    id="ad-duration"
                    type="number"
                    min={3}
                    max={300}
                    value={durationSec}
                    onChange={(e) => setDurationSec(Math.max(3, Number(e.target.value) || 12))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="ad-freq" className="block text-xs font-medium text-slate-700 mb-1">
                    Frequency (every N mins, 0 = loop)
                  </label>
                  <input
                    id="ad-freq"
                    type="number"
                    min={0}
                    max={1440}
                    value={frequencyMinutes}
                    onChange={(e) => setFrequencyMinutes(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs tabular-nums"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Days of Week</span>
                <div className="flex flex-wrap gap-1.5">
                  {DAY_LABELS.map((label, idx) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => toggleDay(idx)}
                      className={`px-2.5 py-1 text-xs font-medium rounded border cursor-pointer ${
                        daysOfWeek.includes(idx)
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Target TVs</span>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={targetAll}
                      onChange={(e) => setTargetAll(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>All Connected TV Displays</span>
                  </label>
                  {!targetAll && (
                    <div className="flex flex-wrap gap-2 pl-5 pt-1">
                      {devices.map((dev) => (
                        <label key={dev.id} className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedDeviceIds.includes(dev.id)}
                            onChange={() => toggleTargetDevice(dev.id)}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>{dev.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Live Advertisement Preview Panel */}
            <div className="flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-700">
                  Live Preview Before Publishing
                </span>
                <div className="aspect-video w-full rounded-lg bg-slate-950 overflow-hidden border border-slate-200 flex items-center justify-center">
                  {type === 'text' ? (
                    <TextSlideCanvas config={textConfig} compact />
                  ) : mediaUrl ? (
                    type === 'video' ? (
                      <video
                        src={mediaUrl}
                        controls
                        muted
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <img
                        src={mediaUrl}
                        alt={name || 'Advertisement preview'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    )
                  ) : (
                    <div className="text-center text-slate-400 p-6 space-y-1">
                      <ImageIcon className="w-7 h-7 mx-auto text-slate-600" />
                      <p className="text-xs">Upload an image or video to preview here</p>
                    </div>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  Placement: <span className="font-medium text-slate-700">{PLACEMENT_LABELS[placement]}</span> ·{' '}
                  {frequencyMinutes === 0
                    ? 'Continuous rotation'
                    : `Every ${frequencyMinutes} min for ${durationSec}s`}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSaveAd(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSaveAd(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Publishing...' : 'Publish & Sync to TV'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 1: Advertisement Campaigns List */}
      {activeTab === 'campaigns' ? (
        <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white">
          {ads.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-900">No advertisements yet</p>
              <p className="text-xs text-slate-500">
                Create an image, video, or text advertisement and publish it directly to connected TVs.
              </p>
            </div>
          ) : (
            ads.map((ad) => {
              const playingOn = playingByAd.get(ad.id) ?? [];
              const syncedDevices = (ad.syncStatuses ?? []).filter((s) => s.status === 'synced');
              const targetSummary = ad.targetDeviceIds.includes('all')
                ? 'All TVs'
                : devices
                    .filter((d) => ad.targetDeviceIds.includes(d.id))
                    .map((d) => d.name)
                    .join(', ') || 'Assigned TVs';

              return (
                <div
                  key={ad.id}
                  className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-20 h-12 rounded-md bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center border border-slate-200">
                      {ad.type === 'image' && ad.mediaUrl ? (
                        <img
                          src={ad.mediaUrl}
                          alt={ad.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : ad.type === 'video' ? (
                        <Film className="w-5 h-5 text-slate-300" />
                      ) : (
                        <Type className="w-5 h-5 text-slate-300" />
                      )}
                    </div>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 truncate">{ad.name}</h3>
                        <span className="text-slate-300">·</span>
                        <span
                          className={`text-xs font-semibold ${
                            ad.status === 'published'
                              ? 'text-emerald-700'
                              : ad.status === 'paused'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {ad.status === 'published'
                            ? 'Published'
                            : ad.status === 'paused'
                              ? 'Paused'
                              : 'Draft'}
                        </span>
                        {playingOn.length > 0 && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="text-xs font-semibold text-blue-600">
                              Playing live on {playingOn.join(', ')}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                        <span>{PLACEMENT_LABELS[ad.placement]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{targetSummary}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {ad.durationSec}s ·{' '}
                          {ad.frequencyMinutes === 0
                            ? 'Continuous'
                            : `Every ${ad.frequencyMinutes}m`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {ad.completedPlaybacks ?? 0} plays
                        </span>
                        {ad.status === 'published' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                syncedDevices.length > 0 ? 'text-emerald-700' : 'text-amber-600'
                              }
                            >
                              {syncedDevices.length > 0
                                ? `Synced (${syncedDevices.length} TV${syncedDevices.length > 1 ? 's' : ''})`
                                : 'Awaiting TV sync'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Remote Control Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPreviewAd(ad)}
                      aria-label={`Preview ${ad.name}`}
                      className="p-2 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditComposer(ad)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Edit / Replace
                    </button>

                    {ad.status === 'draft' ? (
                      <button
                        type="button"
                        onClick={() => handlePublish(ad)}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Publish</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handlePauseResume(ad)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {ad.status === 'published' ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>Resume</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDelete(ad)}
                      aria-label={`Remove ${ad.name}`}
                      className="p-2 rounded-md text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Tab 2: Advertisement Reporting Table */
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Advertisement</th>
                <th className="py-3 px-4">Assigned TV</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Schedule Window</th>
                <th className="py-3 px-4 text-right">Completed Playbacks</th>
                <th className="py-3 px-4 text-right">Last Synchronization</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {reportRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No advertisement reporting records available yet.
                  </td>
                </tr>
              ) : (
                reportRows.map((row) => (
                  <tr key={`${row.adId}-${row.deviceId}`} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{row.adName}</p>
                      <p className="text-[11px] text-slate-500">{PLACEMENT_LABELS[row.placement]}</p>
                    </td>
                    <td className="py-3 px-4 text-slate-700">{row.deviceName}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`font-medium ${
                          row.status === 'published'
                            ? 'text-emerald-700'
                            : row.status === 'paused'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {row.status === 'published'
                          ? 'Published'
                          : row.status === 'paused'
                            ? 'Paused'
                            : 'Draft'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                      {new Date(row.startAt).toLocaleDateString()} –{' '}
                      {new Date(row.endAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.completedPlaybacks}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                      {row.syncStatus === 'synced'
                        ? formatRelativeTime(row.lastSyncAt)
                        : 'Pending TV sync'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Preview Modal */}
      {previewAd && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview advertisement ${previewAd.name}`}
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-6"
        >
          <div className="w-full max-w-2xl rounded-xl bg-white overflow-hidden shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">{previewAd.name}</h4>
                <p className="text-xs text-slate-500">
                  {PLACEMENT_LABELS[previewAd.placement]} · {previewAd.durationSec}s
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAd(null)}
                aria-label="Close advertisement preview"
                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              {previewAd.type === 'image' && previewAd.mediaUrl ? (
                <img
                  src={previewAd.mediaUrl}
                  alt={previewAd.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : previewAd.type === 'video' && previewAd.mediaUrl ? (
                <video
                  src={previewAd.mediaUrl}
                  controls
                  autoPlay
                  className="w-full h-full object-contain"
                />
              ) : (
                <TextSlideCanvas config={previewAd.textConfig || DEFAULT_TEXT_CONFIG} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
