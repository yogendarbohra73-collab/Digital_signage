import type {
  Advertisement,
  Announcement,
  LayoutPresetId,
  MediaItem,
  PlaylistSchedule,
  PlaylistSlot,
  TextStyleConfig,
} from '../types/signage';

export interface LayoutPresetDefinition {
  id: Exclude<LayoutPresetId, 'custom'>;
  label: string;
  description: string;
  widths: [number, number, number];
  activeSections: number;
}

export const LAYOUT_PRESETS: LayoutPresetDefinition[] = [
  {
    id: '45-45-10',
    label: '45% – 45% – 10%',
    description: 'Dual primary stage with vertical info strip',
    widths: [45, 45, 10],
    activeSections: 3,
  },
  {
    id: '50-30-20',
    label: '50% – 30% – 20%',
    description: 'Featured lead canvas with two support columns',
    widths: [50, 30, 20],
    activeSections: 3,
  },
  {
    id: '33-33-34',
    label: '33% – 33% – 34%',
    description: 'Balanced three-column gallery layout',
    widths: [33, 33, 34],
    activeSections: 3,
  },
  {
    id: '60-40',
    label: '60% – 40%',
    description: 'Wide main showcase with companion panel',
    widths: [60, 40, 0],
    activeSections: 2,
  },
  {
    id: '70-30',
    label: '70% – 30%',
    description: 'Cinema focal panel with sidebar feed',
    widths: [70, 30, 0],
    activeSections: 2,
  },
  {
    id: '100',
    label: '100% Full Screen',
    description: 'Single uninterrupted full-bleed display',
    widths: [100, 0, 0],
    activeSections: 1,
  },
];

export const DEFAULT_TEXT_CONFIG: TextStyleConfig = {
  content: 'Welcome to ScreenCraft',
  fontSize: 36,
  fontFamily: 'display',
  fontWeight: 'bold',
  fontStyle: 'normal',
  color: '#FFFFFF',
  backgroundColor: '#0F172A',
  textAlign: 'center',
  scrollMode: 'none',
  scrollSpeed: 4,
};

export function getPresetWidths(presetId: LayoutPresetId): [number, number, number] {
  const found = LAYOUT_PRESETS.find((p) => p.id === presetId);
  return found ? [...found.widths] as [number, number, number] : [45, 45, 10];
}

/**
 * Normalizes custom section widths so they are non-negative integers summing to 100.
 * Zero-width sections are hidden in the display stage.
 */
export function normalizeSectionWidths(raw: number[]): [number, number, number] {
  const safe = [
    Math.max(0, Math.round(Number(raw[0]) || 0)),
    Math.max(0, Math.round(Number(raw[1]) || 0)),
    Math.max(0, Math.round(Number(raw[2]) || 0)),
  ];

  const sum = safe[0] + safe[1] + safe[2];
  if (sum === 0) {
    return [100, 0, 0];
  }
  if (sum === 100) {
    return [safe[0], safe[1], safe[2]];
  }

  // Proportionally scale to 100 while preserving active (>0) sections
  const scaled = safe.map((v) => Math.floor((v / sum) * 100));
  let remainder = 100 - (scaled[0] + scaled[1] + scaled[2]);
  // Add remainder to the largest active section
  let maxIdx = 0;
  for (let i = 1; i < 3; i++) {
    if (safe[i] > safe[maxIdx]) maxIdx = i;
  }
  scaled[maxIdx] += remainder;
  return [scaled[0], scaled[1], scaled[2]];
}

export function detectLayoutPreset(widths: number[]): LayoutPresetId {
  const norm = normalizeSectionWidths(widths);
  for (const preset of LAYOUT_PRESETS) {
    if (
      preset.widths[0] === norm[0] &&
      preset.widths[1] === norm[1] &&
      preset.widths[2] === norm[2]
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return -1;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return -1;
  return hours * 60 + minutes;
}

/**
 * Resolves which playlist slot is currently active based on configured schedules
 * and the current local date/time. Falls back to 'default' if no schedule matches.
 */
export function resolveActivePlaylistSlot(
  schedules: PlaylistSchedule[],
  now: Date
): { slot: PlaylistSlot; activeSchedule: PlaylistSchedule | null } {
  const currentDay = now.getDay(); // 0..6
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  for (const schedule of schedules) {
    if (!schedule.isEnabled) continue;
    if (!schedule.daysOfWeek.includes(currentDay)) continue;

    const startMin = parseTimeToMinutes(schedule.startTime);
    const endMin = parseTimeToMinutes(schedule.endTime);
    if (startMin < 0 || endMin < 0) continue;

    if (startMin < endMin) {
      if (currentMinutes >= startMin && currentMinutes < endMin) {
        return { slot: schedule.playlistSlot, activeSchedule: schedule };
      }
    } else if (startMin > endMin) {
      // Overnight wrap-around schedule (e.g., 22:00 - 06:00)
      if (currentMinutes >= startMin || currentMinutes < endMin) {
        return { slot: schedule.playlistSlot, activeSchedule: schedule };
      }
    }
  }

  return { slot: 'default', activeSchedule: null };
}

/**
 * Selects the ordered playlist items for a section, using the active scheduled slot
 * and falling back to 'default' if the scheduled slot has no items for that section.
 */
export function getSectionPlaylist(
  allItems: MediaItem[],
  sectionIndex: 0 | 1 | 2,
  activeSlot: PlaylistSlot
): MediaItem[] {
  const activeForSection = allItems.filter(
    (item) => item.sectionIndex === sectionIndex && item.isActive
  );

  const slotItems = activeForSection
    .filter((item) => item.playlistSlot === activeSlot)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  if (slotItems.length > 0) {
    return slotItems;
  }

  return activeForSection
    .filter((item) => item.playlistSlot === 'default')
    .sort((a, b) => a.orderIndex - b.orderIndex);
}

/**
 * Computes the next item index in a playlist.
 * Returns null if the playlist is empty or has reached the end without looping.
 */
export function getNextPlaylistIndex(
  currentIndex: number,
  totalItems: number,
  loopPlaylist: boolean
): number | null {
  if (totalItems <= 0) return null;
  if (totalItems === 1) {
    return loopPlaylist ? 0 : null;
  }
  const next = currentIndex + 1;
  if (next < totalItems) return next;
  return loopPlaylist ? 0 : null;
}

/**
 * Checks whether an announcement is active at the given timestamp.
 */
export function isAnnouncementActiveAt(announcement: Announcement, now: Date): boolean {
  if (!announcement.isActive) return false;
  const ts = now.getTime();
  if (announcement.startAt) {
    const startTs = Date.parse(announcement.startAt);
    if (!Number.isNaN(startTs) && ts < startTs) return false;
  }
  if (announcement.endAt) {
    const endTs = Date.parse(announcement.endAt);
    if (!Number.isNaN(endTs) && ts > endTs) return false;
  }
  return true;
}

/**
 * Checks if an advertisement is eligible to play on a given device at `now`.
 */
export function isAdvertisementEligible(
  ad: Advertisement,
  deviceId: string,
  now: Date
): boolean {
  if (ad.status !== 'published') return false;
  if (!ad.targetDeviceIds.includes('all') && !ad.targetDeviceIds.includes(deviceId)) {
    return false;
  }
  if (!ad.daysOfWeek.includes(now.getDay())) return false;

  const ts = now.getTime();
  if (ad.startAt) {
    const startTs = Date.parse(ad.startAt);
    if (!Number.isNaN(startTs) && ts < startTs) return false;
  }
  if (ad.endAt) {
    const endTs = Date.parse(ad.endAt);
    if (!Number.isNaN(endTs) && ts > endTs) return false;
  }

  return true;
}

/**
 * Checks whether an eligible advertisement is due to trigger based on its
 * `frequencyMinutes` and the last time it finished playing on this device.
 */
export function isAdvertisementDue(
  ad: Advertisement,
  deviceId: string,
  now: Date,
  lastPlayedAtMs: number | undefined
): boolean {
  if (!isAdvertisementEligible(ad, deviceId, now)) return false;
  if (ad.frequencyMinutes <= 0) return true;
  if (lastPlayedAtMs === undefined) return true;
  const elapsedMs = now.getTime() - lastPlayedAtMs;
  return elapsedMs >= ad.frequencyMinutes * 60_000;
}

/**
 * Validates that a media URL is safe to bind to <img src> or <video src>.
 * Blocks javascript: and data: schemes to prevent XSS/injection.
 */
export function isSafeMediaUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (
    trimmed.startsWith('/api/uploads/') ||
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('blob:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return 'Full length';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}
