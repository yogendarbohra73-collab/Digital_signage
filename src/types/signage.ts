export type LayoutPresetId =
  | '45-45-10'
  | '50-30-20'
  | '33-33-34'
  | '60-40'
  | '70-30'
  | '100'
  | 'custom';

export type MediaType = 'image' | 'video' | 'text';
export type PlaylistSlot = 'default' | 'morning' | 'afternoon' | 'evening';
export type TextScrollMode = 'none' | 'horizontal' | 'vertical' | 'rotate';
export type DisplayOrientation = 'landscape' | 'portrait';
export type DisplayResolution = '1080p' | '4K';
export type TransitionStyle = 'fade' | 'slide' | 'none';
export type AdPlacement =
  | 'fullscreen'
  | 'section-0'
  | 'section-1'
  | 'section-2'
  | 'playlist-interstitial';
export type AdStatus = 'draft' | 'published' | 'paused';
export type SyncState = 'pending' | 'synced' | 'failed';

export interface TextStyleConfig {
  content: string;
  fontSize: number; // px, e.g. 24 - 96
  fontFamily: 'sans' | 'display' | 'serif' | 'mono';
  fontWeight: 'normal' | 'semibold' | 'bold';
  fontStyle: 'normal' | 'italic';
  color: string;
  backgroundColor: string;
  textAlign: 'left' | 'center' | 'right';
  scrollMode: TextScrollMode;
  scrollSpeed: number; // 1 (slow) to 10 (fast)
}

export interface MediaItem {
  id: string;
  deviceId: string;
  sectionIndex: 0 | 1 | 2;
  playlistSlot: PlaylistSlot;
  orderIndex: number;
  type: MediaType;
  title: string;
  url: string | null;
  mimeType: string | null;
  fileSize: number;
  durationSec: number; // 0 for video means play until video ends
  loopItem: boolean;
  muted: boolean;
  volume: number; // 0 to 1
  fitMode: 'cover' | 'contain';
  textConfig: TextStyleConfig | null;
  isActive: boolean;
  createdAt: string;
}

export interface SectionSettings {
  deviceId: string;
  sectionIndex: 0 | 1 | 2;
  isPaused: boolean;
  loopPlaylist: boolean;
  defaultImageDuration: number;
  autoplayVideo: boolean;
  mutedVideo: boolean;
  volume: number;
}

export interface Announcement {
  id: string;
  deviceId: string; // 'all' or specific deviceId
  sectionIndex: -1 | 0 | 1 | 2; // -1 = full-width ticker bar, 0/1/2 = inside section
  title: string;
  message: string;
  mode: 'ticker' | 'fixed';
  fontSize: number;
  textColor: string;
  bgColor: string;
  scrollSpeed: number; // 1 to 10
  startAt: string | null;
  endAt: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface PlaylistSchedule {
  id: string;
  deviceId: string;
  name: string;
  playlistSlot: PlaylistSlot;
  startTime: string; // "HH:MM" 24-hour
  endTime: string; // "HH:MM" 24-hour
  daysOfWeek: number[]; // 0=Sun..6=Sat
  isEnabled: boolean;
}

export interface AdDeviceSyncStatus {
  deviceId: string;
  deviceName?: string;
  status: SyncState;
  syncedAt: string | null;
}

export interface Advertisement {
  id: string;
  name: string;
  type: MediaType;
  mediaUrl: string | null;
  mimeType: string | null;
  textConfig: TextStyleConfig | null;
  placement: AdPlacement;
  targetDeviceIds: string[]; // ['all'] or specific device IDs
  status: AdStatus;
  startAt: string;
  endAt: string;
  durationSec: number;
  frequencyMinutes: number; // 0 = continuous/dedicated, >0 = every N minutes
  daysOfWeek: number[];
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  syncStatuses?: AdDeviceSyncStatus[];
  completedPlaybacks?: number;
}

export interface Device {
  id: string;
  name: string;
  location: string;
  pairingCode: string;
  layoutPreset: LayoutPresetId;
  sectionWidths: number[]; // always 3 numbers summing to 100 (e.g. [45,45,10] or [60,40,0] or [100,0,0])
  orientation: DisplayOrientation;
  isPaused: boolean;
  resolution: DisplayResolution;
  showClock: boolean;
  transitionStyle: TransitionStyle;
  isOnline: boolean;
  currentlyPlayingAds: string[];
  lastSyncAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface TvManifest {
  version: string;
  generatedAt: string;
  device: Device;
  sectionSettings: SectionSettings[];
  mediaItems: MediaItem[];
  announcements: Announcement[];
  schedules: PlaylistSchedule[];
  advertisements: Advertisement[];
}

export interface AdReportRow {
  adId: string;
  adName: string;
  adType: MediaType;
  placement: AdPlacement;
  status: AdStatus;
  deviceId: string;
  deviceName: string;
  startAt: string;
  endAt: string;
  completedPlaybacks: number;
  syncStatus: SyncState;
  lastSyncAt: string | null;
}

export interface AuthUser {
  id: string;
  userId: string;
  displayName: string;
  role: 'admin';
}

export interface PlaybackEventPayload {
  adId: string;
  startedAt: string;
  completedAt: string;
  durationSec: number;
  placement: AdPlacement;
}
