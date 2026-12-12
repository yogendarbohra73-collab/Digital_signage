import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { generatePairingCode } from './auth';
import { DATA_DIR } from './storage';
import type {
  AdDeviceSyncStatus,
  AdPlacement,
  AdReportRow,
  AdStatus,
  Advertisement,
  Announcement,
  Device,
  LayoutPresetId,
  MediaItem,
  PlaylistSchedule,
  PlaylistSlot,
  SectionSettings,
  SyncState,
  TextStyleConfig,
} from '../src/types/signage';

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
try {
  fs.chmodSync(DATA_DIR, 0o700);
} catch {
  // ignore on platforms without POSIX chmod
}
const DB_PATH = path.resolve(DATA_DIR, 'signage.db');

export const db = new Database(DB_PATH);
try {
  fs.chmodSync(DB_PATH, 0o600);
} catch {
  // ignore
}
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize relational schema
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    pairing_code TEXT NOT NULL UNIQUE,
    device_token_hash TEXT,
    layout_preset TEXT NOT NULL DEFAULT '45-45-10',
    section_widths_json TEXT NOT NULL DEFAULT '[45,45,10]',
    orientation TEXT NOT NULL DEFAULT 'landscape',
    is_paused INTEGER NOT NULL DEFAULT 0,
    resolution TEXT NOT NULL DEFAULT '4K',
    show_clock INTEGER NOT NULL DEFAULT 1,
    transition_style TEXT NOT NULL DEFAULT 'fade',
    last_sync_at TEXT,
    last_seen_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS section_settings (
    device_id TEXT NOT NULL,
    section_index INTEGER NOT NULL,
    is_paused INTEGER NOT NULL DEFAULT 0,
    loop_playlist INTEGER NOT NULL DEFAULT 1,
    default_image_duration INTEGER NOT NULL DEFAULT 8,
    autoplay_video INTEGER NOT NULL DEFAULT 1,
    muted_video INTEGER NOT NULL DEFAULT 1,
    volume REAL NOT NULL DEFAULT 0.8,
    PRIMARY KEY (device_id, section_index),
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS media_items (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    section_index INTEGER NOT NULL,
    playlist_slot TEXT NOT NULL DEFAULT 'default',
    order_index INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT,
    mime_type TEXT,
    file_size INTEGER NOT NULL DEFAULT 0,
    duration_sec INTEGER NOT NULL DEFAULT 8,
    loop_item INTEGER NOT NULL DEFAULT 0,
    muted INTEGER NOT NULL DEFAULT 1,
    volume REAL NOT NULL DEFAULT 0.8,
    fit_mode TEXT NOT NULL DEFAULT 'cover',
    text_config_json TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL DEFAULT 'all',
    section_index INTEGER NOT NULL DEFAULT -1,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'ticker',
    font_size INTEGER NOT NULL DEFAULT 18,
    text_color TEXT NOT NULL DEFAULT '#FFFFFF',
    bg_color TEXT NOT NULL DEFAULT '#0F172A',
    scroll_speed INTEGER NOT NULL DEFAULT 5,
    start_at TEXT,
    end_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL,
    name TEXT NOT NULL,
    playlist_slot TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    days_of_week_json TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS advertisements (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    media_url TEXT,
    mime_type TEXT,
    text_config_json TEXT,
    placement TEXT NOT NULL DEFAULT 'fullscreen',
    target_device_ids_json TEXT NOT NULL DEFAULT '["all"]',
    status TEXT NOT NULL DEFAULT 'draft',
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    duration_sec INTEGER NOT NULL DEFAULT 12,
    frequency_minutes INTEGER NOT NULL DEFAULT 10,
    days_of_week_json TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
    published_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ad_sync_status (
    ad_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    synced_at TEXT,
    PRIMARY KEY (ad_id, device_id),
    FOREIGN KEY (ad_id) REFERENCES advertisements(id) ON DELETE CASCADE,
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS ad_playback_logs (
    id TEXT PRIMARY KEY,
    ad_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    duration_sec INTEGER NOT NULL,
    placement TEXT NOT NULL,
    FOREIGN KEY (ad_id) REFERENCES advertisements(id) ON DELETE CASCADE,
    FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
  );
`);

// Seed realistic initial signage data once if no devices exist yet
function seedInitialDataIfEmpty(): void {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM devices').get() as { count: number };
  if (countRow.count > 0) return;

  const now = new Date().toISOString();
  const lobbyId = 'tv-main-lobby';
  const cafeId = 'tv-cafe-bar';

  const insertDevice = db.prepare(`
    INSERT INTO devices (
      id, name, location, pairing_code, layout_preset, section_widths_json,
      orientation, is_paused, resolution, show_clock, transition_style, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 1, 'fade', ?)
  `);

  insertDevice.run(
    lobbyId,
    'Main Lobby 4K Display',
    'Atrium Entrance · Floor 1',
    generatePairingCode(),
    '45-45-10',
    JSON.stringify([45, 45, 10]),
    'landscape',
    '4K',
    now
  );

  insertDevice.run(
    cafeId,
    'Cafe & Lounge Screen',
    'Ground Floor Espresso Bar',
    generatePairingCode(),
    '60-40',
    JSON.stringify([60, 40, 0]),
    'landscape',
    '1080p',
    now
  );

  const insertSectionSettings = db.prepare(`
    INSERT INTO section_settings (
      device_id, section_index, is_paused, loop_playlist, default_image_duration,
      autoplay_video, muted_video, volume
    ) VALUES (?, ?, 0, 1, 8, 1, 1, 0.8)
  `);

  for (const devId of [lobbyId, cafeId]) {
    for (const idx of [0, 1, 2]) {
      insertSectionSettings.run(devId, idx);
    }
  }

  // Seed rich media items across the 3 independent sections of Main Lobby
  const insertMedia = db.prepare(`
    INSERT INTO media_items (
      id, device_id, section_index, playlist_slot, order_index, type, title,
      url, mime_type, file_size, duration_sec, loop_item, muted, volume,
      fit_mode, text_config_json, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0.8, ?, ?, 1, ?)
  `);

  insertMedia.run(
    'media-lobby-s1-1',
    lobbyId,
    0,
    'default',
    0,
    'image',
    'Atrium Architecture Showcase',
    '/src/assets/images/signage_arch_lobby_1797048040331.jpg',
    'image/jpeg',
    420000,
    10,
    'cover',
    null,
    now
  );

  insertMedia.run(
    'media-lobby-s1-2',
    lobbyId,
    0,
    'default',
    1,
    'image',
    'Flagship Electric Launch',
    '/src/assets/images/signage_ev_ad_1797048044594.jpg',
    'image/jpeg',
    380000,
    10,
    'cover',
    null,
    now
  );

  insertMedia.run(
    'media-lobby-s2-1',
    lobbyId,
    1,
    'default',
    0,
    'image',
    'Artisan Espresso & Croissant Special',
    '/src/assets/images/signage_espresso_promo_1797048041723.jpg',
    'image/jpeg',
    350000,
    8,
    'cover',
    null,
    now
  );

  const welcomeText: TextStyleConfig = {
    content: 'WELCOME TO NORDIC HOUSE\n\nVisitor Wi-Fi: Nordic-Guest\nAuditorium Keynote begins at 2:00 PM in Hall B',
    fontSize: 30,
    fontFamily: 'display',
    fontWeight: 'semibold',
    fontStyle: 'normal',
    color: '#F8FAFC',
    backgroundColor: '#0F172A',
    textAlign: 'center',
    scrollMode: 'none',
    scrollSpeed: 4,
  };

  insertMedia.run(
    'media-lobby-s2-2',
    lobbyId,
    1,
    'default',
    1,
    'text',
    'Lobby Visitor Directory',
    null,
    'text/plain',
    0,
    8,
    'cover',
    JSON.stringify(welcomeText),
    now
  );

  // Section 3 (10% vertical info strip)
  const sidebarText: TextStyleConfig = {
    content: 'HOURS\n07:00\n21:00\n\nGALLERY\nFLOOR 2\n\nCAFE\n20% OFF\n11 AM',
    fontSize: 13,
    fontFamily: 'mono',
    fontWeight: 'semibold',
    fontStyle: 'normal',
    color: '#E2E8F0',
    backgroundColor: '#1E293B',
    textAlign: 'center',
    scrollMode: 'vertical',
    scrollSpeed: 3,
  };

  insertMedia.run(
    'media-lobby-s3-1',
    lobbyId,
    2,
    'default',
    0,
    'text',
    'Vertical Schedule Ticker',
    null,
    'text/plain',
    0,
    12,
    'cover',
    JSON.stringify(sidebarText),
    now
  );

  insertMedia.run(
    'media-lobby-s3-2',
    lobbyId,
    2,
    'default',
    1,
    'image',
    'Evening Pavilion Exhibition',
    '/src/assets/images/signage_gallery_poster_1797048042965.jpg',
    'image/jpeg',
    310000,
    10,
    'cover',
    null,
    now
  );

  // Cafe screen seeded items
  insertMedia.run(
    'media-cafe-s1-1',
    cafeId,
    0,
    'default',
    0,
    'image',
    'Morning Roast & Viennoiserie',
    '/src/assets/images/signage_espresso_promo_1797048041723.jpg',
    'image/jpeg',
    350000,
    10,
    'cover',
    null,
    now
  );

  const cafeMenuText: TextStyleConfig = {
    content: 'TODAY AT THE ESPRESSO BAR\n\nSingle-Origin Pour Over · $5.50\nOat Cortado · $4.75\nButter Croissant · $4.25',
    fontSize: 28,
    fontFamily: 'display',
    fontWeight: 'semibold',
    fontStyle: 'normal',
    color: '#FAF8F5',
    backgroundColor: '#1C1917',
    textAlign: 'left',
    scrollMode: 'none',
    scrollSpeed: 4,
  };

  insertMedia.run(
    'media-cafe-s2-1',
    cafeId,
    1,
    'default',
    0,
    'text',
    'Cafe Menu Board',
    null,
    'text/plain',
    0,
    12,
    'cover',
    JSON.stringify(cafeMenuText),
    now
  );

  // Seed Time-of-Day Playlist Schedules for both devices
  const insertSchedule = db.prepare(`
    INSERT INTO schedules (id, device_id, name, playlist_slot, start_time, end_time, days_of_week_json, is_enabled)
    VALUES (?, ?, ?, ?, ?, ?, '[0,1,2,3,4,5,6]', 1)
  `);

  for (const devId of [lobbyId, cafeId]) {
    insertSchedule.run(`sched-${devId}-morning`, devId, 'Morning Playlist', 'morning', '06:00', '12:00');
    insertSchedule.run(`sched-${devId}-afternoon`, devId, 'Afternoon Playlist', 'afternoon', '12:00', '17:00');
    insertSchedule.run(`sched-${devId}-evening`, devId, 'Evening Playlist', 'evening', '17:00', '22:00');
  }

  // Seed an active Announcement ticker
  db.prepare(`
    INSERT INTO announcements (
      id, device_id, section_index, title, message, mode, font_size,
      text_color, bg_color, scroll_speed, start_at, end_at, is_active, created_at
    ) VALUES (?, 'all', -1, ?, ?, 'ticker', 16, '#F8FAFC', '#0F172A', 5, NULL, NULL, 1, ?)
  `).run(
    'ann-welcome-ticker',
    'Lobby Daily Bulletin',
    'Welcome to Nordic House · Evening Architectural Exhibition opens at 6:00 PM on Floor 2 · Complimentary espresso tasting at Ground Floor Cafe until 3:00 PM',
    now
  );

  // Seed 2 Advertisements (1 published, 1 draft)
  const startWindow = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const endWindow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const insertAd = db.prepare(`
    INSERT INTO advertisements (
      id, name, type, media_url, mime_type, text_config_json, placement,
      target_device_ids_json, status, start_at, end_at, duration_sec,
      frequency_minutes, days_of_week_json, published_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[0,1,2,3,4,5,6]', ?, ?, ?)
  `);

  insertAd.run(
    'ad-ev-flagship',
    'Aurora EV Flagship Showcase',
    'image',
    '/src/assets/images/signage_ev_ad_1797048044594.jpg',
    'image/jpeg',
    null,
    'fullscreen',
    JSON.stringify([lobbyId]),
    'published',
    startWindow,
    endWindow,
    10,
    10,
    now,
    now,
    now
  );

  insertAd.run(
    'ad-cafe-happy-hour',
    'Artisan Pastry Afternoon Promo',
    'image',
    '/src/assets/images/signage_espresso_promo_1797048041723.jpg',
    'image/jpeg',
    null,
    'section-1',
    JSON.stringify(['all']),
    'draft',
    startWindow,
    endWindow,
    12,
    15,
    null,
    now,
    now
  );

  db.prepare(`
    INSERT INTO ad_sync_status (ad_id, device_id, status, synced_at)
    VALUES ('ad-ev-flagship', ?, 'pending', NULL)
  `).run(lobbyId);
}

seedInitialDataIfEmpty();

// Row mapper helpers
export function mapDeviceRow(
  row: Record<string, unknown>,
  onlineSet: Set<string>,
  playingAdsMap: Map<string, string[]>
): Device {
  const id = String(row.id);
  let widths: number[] = [45, 45, 10];
  try {
    const parsed = JSON.parse(String(row.section_widths_json));
    if (Array.isArray(parsed) && parsed.length === 3) {
      widths = parsed.map(Number);
    }
  } catch {
    widths = [45, 45, 10];
  }
  return {
    id,
    name: String(row.name),
    location: String(row.location),
    pairingCode: String(row.pairing_code),
    layoutPreset: String(row.layout_preset) as LayoutPresetId,
    sectionWidths: widths,
    orientation: (row.orientation === 'portrait' ? 'portrait' : 'landscape'),
    isPaused: Boolean(row.is_paused),
    resolution: (row.resolution === '1080p' ? '1080p' : '4K'),
    showClock: Boolean(row.show_clock),
    transitionStyle: (row.transition_style === 'slide' || row.transition_style === 'none'
      ? row.transition_style
      : 'fade'),
    isOnline: onlineSet.has(id),
    currentlyPlayingAds: playingAdsMap.get(id) ?? [],
    lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
    lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
    createdAt: String(row.created_at),
  };
}

export function mapMediaRow(row: Record<string, unknown>): MediaItem {
  let textConfig: TextStyleConfig | null = null;
  if (row.text_config_json) {
    try {
      textConfig = JSON.parse(String(row.text_config_json)) as TextStyleConfig;
    } catch {
      textConfig = null;
    }
  }
  return {
    id: String(row.id),
    deviceId: String(row.device_id),
    sectionIndex: Number(row.section_index) as 0 | 1 | 2,
    playlistSlot: String(row.playlist_slot) as PlaylistSlot,
    orderIndex: Number(row.order_index),
    type: String(row.type) as MediaItem['type'],
    title: String(row.title),
    url: row.url ? String(row.url) : null,
    mimeType: row.mime_type ? String(row.mime_type) : null,
    fileSize: Number(row.file_size || 0),
    durationSec: Number(row.duration_sec ?? 8),
    loopItem: Boolean(row.loop_item),
    muted: Boolean(row.muted),
    volume: Number(row.volume ?? 0.8),
    fitMode: row.fit_mode === 'contain' ? 'contain' : 'cover',
    textConfig,
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

export function mapSectionSettingsRow(row: Record<string, unknown>): SectionSettings {
  return {
    deviceId: String(row.device_id),
    sectionIndex: Number(row.section_index) as 0 | 1 | 2,
    isPaused: Boolean(row.is_paused),
    loopPlaylist: Boolean(row.loop_playlist),
    defaultImageDuration: Number(row.default_image_duration ?? 8),
    autoplayVideo: Boolean(row.autoplay_video),
    mutedVideo: Boolean(row.muted_video),
    volume: Number(row.volume ?? 0.8),
  };
}

export function mapAnnouncementRow(row: Record<string, unknown>): Announcement {
  return {
    id: String(row.id),
    deviceId: String(row.device_id),
    sectionIndex: Number(row.section_index) as -1 | 0 | 1 | 2,
    title: String(row.title),
    message: String(row.message),
    mode: row.mode === 'fixed' ? 'fixed' : 'ticker',
    fontSize: Number(row.font_size ?? 18),
    textColor: String(row.text_color ?? '#FFFFFF'),
    bgColor: String(row.bg_color ?? '#0F172A'),
    scrollSpeed: Number(row.scroll_speed ?? 5),
    startAt: row.start_at ? String(row.start_at) : null,
    endAt: row.end_at ? String(row.end_at) : null,
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

export function mapScheduleRow(row: Record<string, unknown>): PlaylistSchedule {
  let days = [0, 1, 2, 3, 4, 5, 6];
  try {
    const parsed = JSON.parse(String(row.days_of_week_json));
    if (Array.isArray(parsed)) days = parsed.map(Number);
  } catch {
    days = [0, 1, 2, 3, 4, 5, 6];
  }
  return {
    id: String(row.id),
    deviceId: String(row.device_id),
    name: String(row.name),
    playlistSlot: String(row.playlist_slot) as PlaylistSlot,
    startTime: String(row.start_time),
    endTime: String(row.end_time),
    daysOfWeek: days,
    isEnabled: Boolean(row.is_enabled),
  };
}

export function mapAdvertisementRow(
  row: Record<string, unknown>,
  syncStatuses?: AdDeviceSyncStatus[],
  completedPlaybacks?: number
): Advertisement {
  let targetDeviceIds: string[] = ['all'];
  let daysOfWeek: number[] = [0, 1, 2, 3, 4, 5, 6];
  let textConfig: TextStyleConfig | null = null;
  try {
    targetDeviceIds = JSON.parse(String(row.target_device_ids_json));
  } catch {
    targetDeviceIds = ['all'];
  }
  try {
    daysOfWeek = JSON.parse(String(row.days_of_week_json));
  } catch {
    daysOfWeek = [0, 1, 2, 3, 4, 5, 6];
  }
  if (row.text_config_json) {
    try {
      textConfig = JSON.parse(String(row.text_config_json)) as TextStyleConfig;
    } catch {
      textConfig = null;
    }
  }
  return {
    id: String(row.id),
    name: String(row.name),
    type: String(row.type) as Advertisement['type'],
    mediaUrl: row.media_url ? String(row.media_url) : null,
    mimeType: row.mime_type ? String(row.mime_type) : null,
    textConfig,
    placement: String(row.placement) as AdPlacement,
    targetDeviceIds,
    status: String(row.status) as AdStatus,
    startAt: String(row.start_at),
    endAt: String(row.end_at),
    durationSec: Number(row.duration_sec ?? 12),
    frequencyMinutes: Number(row.frequency_minutes ?? 10),
    daysOfWeek,
    publishedAt: row.published_at ? String(row.published_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    syncStatuses,
    completedPlaybacks,
  };
}

export function buildAdReportRows(): AdReportRow[] {
  const ads = db.prepare('SELECT * FROM advertisements ORDER BY updated_at DESC').all() as Record<
    string,
    unknown
  >[];
  const devices = db.prepare('SELECT id, name FROM devices').all() as { id: string; name: string }[];
  const deviceMap = new Map(devices.map((d) => [d.id, d.name]));

  const syncRows = db.prepare('SELECT * FROM ad_sync_status').all() as {
    ad_id: string;
    device_id: string;
    status: SyncState;
    synced_at: string | null;
  }[];
  const syncMap = new Map(syncRows.map((s) => [`${s.ad_id}:${s.device_id}`, s]));

  const logCounts = db
    .prepare(
      'SELECT ad_id, device_id, COUNT(*) as count FROM ad_playback_logs GROUP BY ad_id, device_id'
    )
    .all() as { ad_id: string; device_id: string; count: number }[];
  const countMap = new Map(logCounts.map((c) => [`${c.ad_id}:${c.device_id}`, c.count]));

  const rows: AdReportRow[] = [];
  for (const adRow of ads) {
    const ad = mapAdvertisementRow(adRow);
    const targetIds = ad.targetDeviceIds.includes('all')
      ? devices.map((d) => d.id)
      : ad.targetDeviceIds.filter((id) => deviceMap.has(id));

    if (targetIds.length === 0) {
      rows.push({
        adId: ad.id,
        adName: ad.name,
        adType: ad.type,
        placement: ad.placement,
        status: ad.status,
        deviceId: 'unassigned',
        deviceName: 'No TV assigned',
        startAt: ad.startAt,
        endAt: ad.endAt,
        completedPlaybacks: 0,
        syncStatus: 'pending',
        lastSyncAt: null,
      });
      continue;
    }

    for (const devId of targetIds) {
      const key = `${ad.id}:${devId}`;
      const sync = syncMap.get(key);
      rows.push({
        adId: ad.id,
        adName: ad.name,
        adType: ad.type,
        placement: ad.placement,
        status: ad.status,
        deviceId: devId,
        deviceName: deviceMap.get(devId) ?? devId,
        startAt: ad.startAt,
        endAt: ad.endAt,
        completedPlaybacks: countMap.get(key) ?? 0,
        syncStatus: sync?.status ?? 'pending',
        lastSyncAt: sync?.synced_at ?? null,
      });
    }
  }
  return rows;
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}
