import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  generateOpaqueToken,
  generatePairingCode,
  hashPassword,
  hashToken,
  verifyEnvAdminCredentials,
  verifyPassword,
} from './server/auth';
import {
  buildAdReportRows,
  db,
  mapAdvertisementRow,
  mapAnnouncementRow,
  mapDeviceRow,
  mapMediaRow,
  mapScheduleRow,
  mapSectionSettingsRow,
  newId,
} from './server/db';
import {
  ALLOWED_MEDIA_MIMES,
  deleteUploadedFileIfLocal,
  resolveSafeUploadPath,
  uploadMiddleware,
  validateMediaMagicBytes,
} from './server/storage';
import {
  SlidingWindowRateLimiter,
  createRateLimitMiddleware,
  getClientIp,
  isSameOriginWebSocket,
  isValidTimeHHMM,
  sanitizeDaysOfWeek,
  sanitizeHexColor,
  sanitizePlacement,
  sanitizePlaylistSlot,
  sanitizeTextConfig,
  sanitizeUploadContentType,
  securityHeadersMiddleware,
} from './server/security';
import {
  detectLayoutPreset,
  isSafeMediaUrl,
  normalizeSectionWidths,
} from './src/utils/signageLogic';
import type {
  AdDeviceSyncStatus,
  Advertisement,
  AuthUser,
  Device,
  PlaybackEventPayload,
  TvManifest,
} from './src/types/signage';

const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const authLimiter = new SlidingWindowRateLimiter(10, RATE_LIMIT_WINDOW_MS);
const pairLimiter = new SlidingWindowRateLimiter(10, RATE_LIMIT_WINDOW_MS);

const loginRateLimit = createRateLimitMiddleware(
  authLimiter,
  'auth-login',
  'Too many login attempts.'
);
const setupRateLimit = createRateLimitMiddleware(
  authLimiter,
  'auth-setup',
  'Too many account setup attempts.'
);
const passwordRateLimit = createRateLimitMiddleware(
  authLimiter,
  'auth-password',
  'Too many password update attempts.'
);
const pairRateLimit = createRateLimitMiddleware(
  pairLimiter,
  'tv-pair',
  'Too many device pairing attempts.'
);

// Periodically prune expired sessions and stale rate-limit buckets
const maintenanceTimer = setInterval(() => {
  try {
    db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(new Date().toISOString());
    authLimiter.prune();
    pairLimiter.prune();
  } catch {
    // non-fatal background cleanup
  }
}, 15 * 60 * 1000);
maintenanceTimer.unref();

const app = express();
app.disable('x-powered-by');
app.use(securityHeadersMiddleware);
app.use(express.json({ limit: '4mb' }));

// Live WebSocket presence registries
const tvSockets = new Map<string, Set<WebSocket>>();
const adminSockets = new Set<WebSocket>();
const tvPlayingAds = new Map<string, string[]>();

function getOnlineDeviceIds(): Set<string> {
  const online = new Set<string>();
  for (const [deviceId, sockets] of tvSockets.entries()) {
    if (sockets.size > 0) online.add(deviceId);
  }
  return online;
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToAdmins(payload: unknown): void {
  for (const ws of adminSockets) {
    sendJson(ws, payload);
  }
}

function broadcastToDevice(deviceId: string, payload: unknown): boolean {
  const sockets = tvSockets.get(deviceId);
  if (!sockets || sockets.size === 0) return false;
  for (const ws of sockets) {
    sendJson(ws, payload);
  }
  return true;
}

function broadcastManifestUpdate(targetDeviceIds: string[] | 'all', reason: string): string[] {
  const notified: string[] = [];
  const ids =
    targetDeviceIds === 'all' || targetDeviceIds.includes('all')
      ? (db.prepare('SELECT id FROM devices').all() as { id: string }[]).map((d) => d.id)
      : targetDeviceIds;

  const payload = {
    type: 'manifest:update',
    reason,
    timestamp: new Date().toISOString(),
  };

  for (const id of ids) {
    if (broadcastToDevice(id, payload)) {
      notified.push(id);
    }
  }
  return notified;
}

// Helper to construct a full TvManifest for a given deviceId
function buildTvManifest(deviceId: string): TvManifest | null {
  const devRow = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as
    | Record<string, unknown>
    | undefined;
  if (!devRow) return null;

  const device = mapDeviceRow(devRow, getOnlineDeviceIds(), tvPlayingAds);

  const sectionSettingsRows = db
    .prepare('SELECT * FROM section_settings WHERE device_id = ? ORDER BY section_index ASC')
    .all(deviceId) as Record<string, unknown>[];
  const sectionSettings = sectionSettingsRows.map(mapSectionSettingsRow);

  const mediaRows = db
    .prepare(
      'SELECT * FROM media_items WHERE device_id = ? ORDER BY section_index ASC, order_index ASC, created_at ASC'
    )
    .all(deviceId) as Record<string, unknown>[];
  const mediaItems = mediaRows.map(mapMediaRow);

  const announcementRows = db
    .prepare(
      "SELECT * FROM announcements WHERE device_id = 'all' OR device_id = ? ORDER BY created_at DESC"
    )
    .all(deviceId) as Record<string, unknown>[];
  const announcements = announcementRows.map(mapAnnouncementRow);

  const scheduleRows = db
    .prepare('SELECT * FROM schedules WHERE device_id = ? ORDER BY start_time ASC')
    .all(deviceId) as Record<string, unknown>[];
  const schedules = scheduleRows.map(mapScheduleRow);

  const adRows = db
    .prepare("SELECT * FROM advertisements WHERE status = 'published' ORDER BY updated_at DESC")
    .all() as Record<string, unknown>[];
  const advertisements = adRows
    .map((r) => mapAdvertisementRow(r))
    .filter(
      (ad) => ad.targetDeviceIds.includes('all') || ad.targetDeviceIds.includes(deviceId)
    );

  const now = new Date().toISOString();
  return {
    version: `${Date.now()}`,
    generatedAt: now,
    device,
    sectionSettings,
    mediaItems,
    announcements,
    schedules,
    advertisements,
  };
}

function enrichAdvertisement(row: Record<string, unknown>): Advertisement {
  const adId = String(row.id);
  const syncRows = db
    .prepare(
      `SELECT s.device_id, s.status, s.synced_at, d.name as device_name
       FROM ad_sync_status s
       LEFT JOIN devices d ON d.id = s.device_id
       WHERE s.ad_id = ?`
    )
    .all(adId) as {
    device_id: string;
    status: AdDeviceSyncStatus['status'];
    synced_at: string | null;
    device_name: string | null;
  }[];

  const countRow = db
    .prepare('SELECT COUNT(*) as count FROM ad_playback_logs WHERE ad_id = ?')
    .get(adId) as { count: number };

  return mapAdvertisementRow(
    row,
    syncRows.map((s) => ({
      deviceId: s.device_id,
      deviceName: s.device_name ?? s.device_id,
      status: s.status,
      syncedAt: s.synced_at,
    })),
    countRow.count
  );
}

// ============================================================================
// Authentication helpers & middleware
// ============================================================================

function getBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

function resolveAdminByToken(token: string | null): AuthUser | null {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const session = db
    .prepare('SELECT user_id, expires_at FROM admin_sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

  if (!session) return null;
  if (Date.parse(session.expires_at) < Date.now()) {
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  if (session.user_id === '__env_admin__') {
    const envUser = process.env.ADMIN_USER_ID?.trim() || 'admin';
    return {
      id: '__env_admin__',
      userId: envUser,
      displayName: 'System Administrator',
      role: 'admin',
    };
  }

  const user = db
    .prepare('SELECT id, user_id, display_name, role FROM users WHERE id = ?')
    .get(session.user_id) as
    | { id: string; user_id: string; display_name: string; role: 'admin' }
    | undefined;

  if (!user) return null;
  return {
    id: user.id,
    userId: user.user_id,
    displayName: user.display_name,
    role: user.role,
  };
}

function createAdminSession(internalUserId: string): string {
  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(
    'INSERT INTO admin_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, internalUserId, expiresAt, now.toISOString());
  return token;
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const user = resolveAdminByToken(getBearerToken(req));
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please log in.' });
    return;
  }
  (req as express.Request & { authUser?: AuthUser }).authUser = user;
  next();
}

function resolveDeviceByToken(token: string | null): Device | null {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db
    .prepare('SELECT * FROM devices WHERE device_token_hash = ?')
    .get(tokenHash) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapDeviceRow(row, getOnlineDeviceIds(), tvPlayingAds);
}

function requireTvDevice(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const device = resolveDeviceByToken(getBearerToken(req));
  if (!device) {
    res.status(401).json({ error: 'Unauthorized TV device. Please re-pair this display.' });
    return;
  }
  (req as express.Request & { tvDevice?: Device }).tvDevice = device;
  next();
}

// ============================================================================
// Public Media Upload Serving (with path traversal confinement & HTTP Range)
// ============================================================================

app.get('/api/uploads/:filename', (req, res) => {
  const safePath = resolveSafeUploadPath(req.params.filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Media file not found' });
    return;
  }
  const contentType = sanitizeUploadContentType(path.basename(safePath));
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(safePath);
});

// ============================================================================
// Auth Routes
// ============================================================================

app.get('/api/auth/status', (_req, res) => {
  const envConfigured = Boolean(process.env.ADMIN_PASSWORD?.trim());
  const userCount = (db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number })
    .count;
  res.json({
    initialized: envConfigured || userCount > 0,
    envConfigured,
  });
});

app.post('/api/auth/setup', setupRateLimit, (req, res) => {
  if (process.env.ADMIN_PASSWORD?.trim()) {
    res.status(403).json({
      error: 'Admin credentials are managed via environment variables. Please sign in.',
    });
    return;
  }

  const userId = String(req.body?.userId ?? '').trim();
  const displayName = (String(req.body?.displayName ?? '').trim() || userId).slice(0, 80);
  const password = String(req.body?.password ?? '');

  if (userId.length < 3 || userId.length > 48 || !/^[a-zA-Z0-9._@-]+$/.test(userId)) {
    res.status(400).json({
      error: 'User ID must be 3–48 characters (letters, numbers, ., _, -, @).',
    });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const setupTx = db.transaction(() => {
    const existing = (db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number })
      .count;
    if (existing > 0) {
      return null;
    }
    const id = newId('usr');
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO users (id, user_id, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, userId, displayName, hashPassword(password), 'admin', now);
    return { id, userId, displayName, role: 'admin' as const };
  });

  const created = setupTx();
  if (!created) {
    res.status(403).json({ error: 'Administrator account has already been set up. Please sign in.' });
    return;
  }

  const token = createAdminSession(created.id);
  res.status(201).json({ token, user: created });
});

app.post('/api/auth/login', loginRateLimit, (req, res) => {
  const userId = String(req.body?.userId ?? '').trim();
  const password = String(req.body?.password ?? '');

  if (!userId || !password) {
    res.status(400).json({ error: 'User ID and password are required.' });
    return;
  }

  // Environment variable credentials override claimed fallback when configured
  if (process.env.ADMIN_PASSWORD?.trim()) {
    if (!verifyEnvAdminCredentials(userId, password)) {
      res.status(401).json({ error: 'Invalid User ID or password.' });
      return;
    }
    authLimiter.reset(`auth-login:${getClientIp(req)}`);
    const token = createAdminSession('__env_admin__');
    const envUser = process.env.ADMIN_USER_ID?.trim() || 'admin';
    res.json({
      token,
      user: {
        id: '__env_admin__',
        userId: envUser,
        displayName: 'System Administrator',
        role: 'admin',
      },
    });
    return;
  }

  const userRow = db
    .prepare('SELECT id, user_id, display_name, password_hash, role FROM users WHERE user_id = ?')
    .get(userId) as
    | {
        id: string;
        user_id: string;
        display_name: string;
        password_hash: string;
        role: 'admin';
      }
    | undefined;

  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    res.status(401).json({ error: 'Invalid User ID or password.' });
    return;
  }

  authLimiter.reset(`auth-login:${getClientIp(req)}`);
  const token = createAdminSession(userRow.id);
  res.json({
    token,
    user: {
      id: userRow.id,
      userId: userRow.user_id,
      displayName: userRow.display_name,
      role: userRow.role,
    },
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = getBearerToken(req);
  if (token) {
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(hashToken(token));
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAdmin, (req, res) => {
  const authUser = (req as express.Request & { authUser: AuthUser }).authUser;
  res.json({ user: authUser });
});

app.post('/api/auth/password', passwordRateLimit, requireAdmin, (req, res) => {
  const authUser = (req as express.Request & { authUser: AuthUser }).authUser;
  if (authUser.id === '__env_admin__') {
    res.status(400).json({
      error: 'Password is managed by environment variables (ADMIN_PASSWORD).',
    });
    return;
  }

  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  const displayName = String(req.body?.displayName ?? '').trim().slice(0, 80);

  const row = db
    .prepare('SELECT password_hash, display_name FROM users WHERE id = ?')
    .get(authUser.id) as { password_hash: string; display_name: string } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  if (newPassword) {
    if (!verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ?, display_name = ? WHERE id = ?').run(
      hashPassword(newPassword),
      displayName || row.display_name,
      authUser.id
    );
    // Revoke all other active sessions for this user upon password change
    const currentToken = getBearerToken(req);
    if (currentToken) {
      db.prepare('DELETE FROM admin_sessions WHERE user_id = ? AND token_hash != ?').run(
        authUser.id,
        hashToken(currentToken)
      );
    }
  } else if (displayName) {
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName, authUser.id);
  }

  res.json({
    ok: true,
    user: {
      ...authUser,
      displayName: displayName || row.display_name,
    },
  });
});

// ============================================================================
// Admin Routes: Devices & Layouts
// ============================================================================

app.get('/api/devices', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT * FROM devices ORDER BY created_at ASC').all() as Record<
    string,
    unknown
  >[];
  const online = getOnlineDeviceIds();
  res.json({
    devices: rows.map((r) => mapDeviceRow(r, online, tvPlayingAds)),
  });
});

app.post('/api/devices', requireAdmin, (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const location = (String(req.body?.location ?? '').trim() || 'Display Zone').slice(0, 120);
  const orientation = req.body?.orientation === 'portrait' ? 'portrait' : 'landscape';
  const resolution = req.body?.resolution === '1080p' ? '1080p' : '4K';

  if (!name || name.length > 80) {
    res.status(400).json({ error: 'Display name is required (max 80 characters).' });
    return;
  }

  const id = newId('tv');
  const pairingCode = generatePairingCode();
  const now = new Date().toISOString();

  const createTx = db.transaction(() => {
    db.prepare(
      `INSERT INTO devices (
        id, name, location, pairing_code, layout_preset, section_widths_json,
        orientation, is_paused, resolution, show_clock, transition_style, created_at
      ) VALUES (?, ?, ?, ?, '45-45-10', '[45,45,10]', ?, 0, ?, 1, 'fade', ?)`
    ).run(id, name, location, pairingCode, orientation, resolution, now);

    const insertSec = db.prepare(
      `INSERT INTO section_settings (
        device_id, section_index, is_paused, loop_playlist, default_image_duration,
        autoplay_video, muted_video, volume
      ) VALUES (?, ?, 0, 1, 8, 1, 1, 0.8)`
    );
    for (const idx of [0, 1, 2]) {
      insertSec.run(id, idx);
    }

    const insertSched = db.prepare(
      `INSERT INTO schedules (id, device_id, name, playlist_slot, start_time, end_time, days_of_week_json, is_enabled)
       VALUES (?, ?, ?, ?, ?, ?, '[0,1,2,3,4,5,6]', 1)`
    );
    insertSched.run(newId('sched'), id, 'Morning Playlist', 'morning', '06:00', '12:00');
    insertSched.run(newId('sched'), id, 'Afternoon Playlist', 'afternoon', '12:00', '17:00');
    insertSched.run(newId('sched'), id, 'Evening Playlist', 'evening', '17:00', '22:00');
  });

  createTx();
  const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({
    device: mapDeviceRow(row, getOnlineDeviceIds(), tvPlayingAds),
  });
});

app.patch('/api/devices/:id', requireAdmin, (req, res) => {
  const deviceId = req.params.id;
  const existing = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Display not found.' });
    return;
  }

  const name =
    req.body?.name !== undefined
      ? (String(req.body.name).trim() || String(existing.name)).slice(0, 80)
      : String(existing.name);
  const location =
    req.body?.location !== undefined
      ? String(req.body.location).trim().slice(0, 120)
      : String(existing.location);
  const orientation =
    req.body?.orientation === 'portrait' || req.body?.orientation === 'landscape'
      ? req.body.orientation
      : String(existing.orientation);
  const resolution =
    req.body?.resolution === '1080p' || req.body?.resolution === '4K'
      ? req.body.resolution
      : String(existing.resolution);
  const isPaused =
    req.body?.isPaused !== undefined ? (req.body.isPaused ? 1 : 0) : Number(existing.is_paused);
  const showClock =
    req.body?.showClock !== undefined ? (req.body.showClock ? 1 : 0) : Number(existing.show_clock);
  const transitionStyle =
    req.body?.transitionStyle === 'fade' ||
    req.body?.transitionStyle === 'slide' ||
    req.body?.transitionStyle === 'none'
      ? req.body.transitionStyle
      : String(existing.transition_style);

  let widths: number[] = JSON.parse(String(existing.section_widths_json));
  let preset = String(existing.layout_preset);

  if (Array.isArray(req.body?.sectionWidths) && req.body.sectionWidths.length === 3) {
    widths = normalizeSectionWidths(req.body.sectionWidths);
    preset = req.body?.layoutPreset ? String(req.body.layoutPreset) : detectLayoutPreset(widths);
  }

  db.prepare(
    `UPDATE devices
     SET name = ?, location = ?, layout_preset = ?, section_widths_json = ?,
         orientation = ?, is_paused = ?, resolution = ?, show_clock = ?, transition_style = ?
     WHERE id = ?`
  ).run(
    name,
    location,
    preset,
    JSON.stringify(widths),
    orientation,
    isPaused,
    resolution,
    showClock,
    transitionStyle,
    deviceId
  );

  const updated = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate([deviceId], 'device:updated');
  res.json({
    device: mapDeviceRow(updated, getOnlineDeviceIds(), tvPlayingAds),
  });
});

app.post('/api/devices/:id/rotate-code', requireAdmin, (req, res) => {
  const deviceId = req.params.id;
  const existing = db.prepare('SELECT id FROM devices WHERE id = ?').get(deviceId);
  if (!existing) {
    res.status(404).json({ error: 'Display not found.' });
    return;
  }
  const newCode = generatePairingCode();
  const revoke = Boolean(req.body?.revokeExisting);
  if (revoke) {
    db.prepare('UPDATE devices SET pairing_code = ?, device_token_hash = NULL WHERE id = ?').run(
      newCode,
      deviceId
    );
  } else {
    db.prepare('UPDATE devices SET pairing_code = ? WHERE id = ?').run(newCode, deviceId);
  }
  const updated = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as Record<
    string,
    unknown
  >;
  res.json({ device: mapDeviceRow(updated, getOnlineDeviceIds(), tvPlayingAds) });
});

app.delete('/api/devices/:id', requireAdmin, (req, res) => {
  const deviceId = req.params.id;
  const total = (db.prepare('SELECT COUNT(*) as count FROM devices').get() as { count: number })
    .count;
  if (total <= 1) {
    res.status(400).json({ error: 'At least one display must remain configured.' });
    return;
  }
  db.prepare('DELETE FROM devices WHERE id = ?').run(deviceId);
  res.json({ ok: true });
});

// ============================================================================
// Admin Routes: Workspace, Sections, Media Upload & Playlist Management
// ============================================================================

app.get('/api/devices/:id/workspace', requireAdmin, (req, res) => {
  const manifest = buildTvManifest(req.params.id);
  if (!manifest) {
    res.status(404).json({ error: 'Display not found.' });
    return;
  }
  res.json(manifest);
});

app.patch('/api/devices/:id/sections/:sectionIndex', requireAdmin, (req, res) => {
  const deviceId = req.params.id;
  const sectionIndex = Number(req.params.sectionIndex);
  if (![0, 1, 2].includes(sectionIndex)) {
    res.status(400).json({ error: 'Invalid section index.' });
    return;
  }

  const existing = db
    .prepare('SELECT * FROM section_settings WHERE device_id = ? AND section_index = ?')
    .get(deviceId, sectionIndex) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Section settings not found.' });
    return;
  }

  const isPaused =
    req.body?.isPaused !== undefined ? (req.body.isPaused ? 1 : 0) : Number(existing.is_paused);
  const loopPlaylist =
    req.body?.loopPlaylist !== undefined
      ? req.body.loopPlaylist
        ? 1
        : 0
      : Number(existing.loop_playlist);
  const defaultImageDuration =
    req.body?.defaultImageDuration !== undefined
      ? Math.max(2, Math.min(300, Number(req.body.defaultImageDuration) || 8))
      : Number(existing.default_image_duration);
  const autoplayVideo =
    req.body?.autoplayVideo !== undefined
      ? req.body.autoplayVideo
        ? 1
        : 0
      : Number(existing.autoplay_video);
  const mutedVideo =
    req.body?.mutedVideo !== undefined
      ? req.body.mutedVideo
        ? 1
        : 0
      : Number(existing.muted_video);
  const volume =
    req.body?.volume !== undefined
      ? Math.max(0, Math.min(1, Number(req.body.volume)))
      : Number(existing.volume);

  db.prepare(
    `UPDATE section_settings
     SET is_paused = ?, loop_playlist = ?, default_image_duration = ?,
         autoplay_video = ?, muted_video = ?, volume = ?
     WHERE device_id = ? AND section_index = ?`
  ).run(
    isPaused,
    loopPlaylist,
    defaultImageDuration,
    autoplayVideo,
    mutedVideo,
    volume,
    deviceId,
    sectionIndex
  );

  const updated = db
    .prepare('SELECT * FROM section_settings WHERE device_id = ? AND section_index = ?')
    .get(deviceId, sectionIndex) as Record<string, unknown>;

  broadcastManifestUpdate([deviceId], 'section:updated');
  res.json({ sectionSettings: mapSectionSettingsRow(updated) });
});

app.post(
  '/api/media/upload',
  requireAdmin,
  (req, res, next) => {
    uploadMiddleware.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Upload failed.' });
        return;
      }
      next();
    });
  },
  (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please select a valid image or video file to upload.' });
      return;
    }

    const mime = file.mimetype.toLowerCase();
    const allowed = ALLOWED_MEDIA_MIMES[mime];
    if (!allowed || !validateMediaMagicBytes(file.path, mime)) {
      try {
        fs.unlinkSync(file.path);
      } catch {
        // ignore
      }
      res.status(400).json({
        error:
          'File signature validation failed. Upload a genuine JPG, PNG, GIF, WebP, MP4, WebM, OGG, or MOV file.',
      });
      return;
    }

    const url = `/api/uploads/${file.filename}`;
    const purpose = String(req.body?.purpose ?? 'section');

    // If uploading media specifically for an Advertisement asset
    if (purpose === 'ad') {
      res.status(201).json({
        asset: {
          url,
          mimeType: mime,
          fileSize: file.size,
          type: allowed.kind,
          originalName: file.originalname,
        },
      });
      return;
    }

    const deviceId = String(req.body?.deviceId ?? '').trim();
    const sectionIndex = Number(req.body?.sectionIndex ?? 0);
    const playlistSlot = sanitizePlaylistSlot(req.body?.playlistSlot ?? 'default');
    const title = (
      String(req.body?.title ?? '').trim() ||
      file.originalname.replace(/\.[^/.]+$/, '')
    ).slice(0, 120);
    const durationSec =
      allowed.kind === 'video'
        ? Math.max(0, Math.min(3600, Number(req.body?.durationSec ?? 0) || 0))
        : Math.max(2, Math.min(300, Number(req.body?.durationSec ?? 8) || 8));
    const fitMode = req.body?.fitMode === 'contain' ? 'contain' : 'cover';

    const deviceExists = db.prepare('SELECT id FROM devices WHERE id = ?').get(deviceId);
    if (!deviceExists || ![0, 1, 2].includes(sectionIndex)) {
      try {
        fs.unlinkSync(file.path);
      } catch {
        // ignore
      }
      res.status(400).json({ error: 'Valid display and section (0-2) are required.' });
      return;
    }

    const maxOrder = db
      .prepare(
        'SELECT COALESCE(MAX(order_index), -1) as maxOrder FROM media_items WHERE device_id = ? AND section_index = ? AND playlist_slot = ?'
      )
      .get(deviceId, sectionIndex, playlistSlot) as { maxOrder: number };

    const id = newId('media');
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO media_items (
        id, device_id, section_index, playlist_slot, order_index, type, title,
        url, mime_type, file_size, duration_sec, loop_item, muted, volume,
        fit_mode, text_config_json, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0.8, ?, NULL, 1, ?)`
    ).run(
      id,
      deviceId,
      sectionIndex,
      playlistSlot,
      maxOrder.maxOrder + 1,
      allowed.kind,
      title,
      url,
      mime,
      file.size,
      durationSec,
      fitMode,
      now
    );

    const created = db.prepare('SELECT * FROM media_items WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    broadcastManifestUpdate([deviceId], 'media:uploaded');
    res.status(201).json({ item: mapMediaRow(created) });
  }
);

app.post('/api/media/text', requireAdmin, (req, res) => {
  const deviceId = String(req.body?.deviceId ?? '').trim();
  const sectionIndex = Number(req.body?.sectionIndex ?? 0);
  const playlistSlot = sanitizePlaylistSlot(req.body?.playlistSlot ?? 'default');
  const title = (String(req.body?.title ?? '').trim() || 'Text Slide').slice(0, 120);
  const durationSec = Math.max(3, Math.min(300, Number(req.body?.durationSec ?? 10) || 10));
  const textConfig = sanitizeTextConfig(req.body?.textConfig);

  if (!textConfig) {
    res.status(400).json({ error: 'Text content cannot be empty.' });
    return;
  }

  const deviceExists = db.prepare('SELECT id FROM devices WHERE id = ?').get(deviceId);
  if (!deviceExists || ![0, 1, 2].includes(sectionIndex)) {
    res.status(400).json({ error: 'Valid display and section (0-2) are required.' });
    return;
  }

  const maxOrder = db
    .prepare(
      'SELECT COALESCE(MAX(order_index), -1) as maxOrder FROM media_items WHERE device_id = ? AND section_index = ? AND playlist_slot = ?'
    )
    .get(deviceId, sectionIndex, playlistSlot) as { maxOrder: number };

  const id = newId('text');
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO media_items (
      id, device_id, section_index, playlist_slot, order_index, type, title,
      url, mime_type, file_size, duration_sec, loop_item, muted, volume,
      fit_mode, text_config_json, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, 'text', ?, NULL, 'text/plain', 0, ?, 0, 1, 0.8, 'cover', ?, 1, ?)`
  ).run(
    id,
    deviceId,
    sectionIndex,
    playlistSlot,
    maxOrder.maxOrder + 1,
    title,
    durationSec,
    JSON.stringify(textConfig),
    now
  );

  const created = db.prepare('SELECT * FROM media_items WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate([deviceId], 'media:text-created');
  res.status(201).json({ item: mapMediaRow(created) });
});

app.patch('/api/media/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM media_items WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Media item not found.' });
    return;
  }

  const title =
    req.body?.title !== undefined
      ? (String(req.body.title).trim() || String(existing.title)).slice(0, 120)
      : String(existing.title);
  const durationSec =
    req.body?.durationSec !== undefined
      ? Math.max(0, Math.min(600, Number(req.body.durationSec) || 0))
      : Number(existing.duration_sec);
  const loopItem =
    req.body?.loopItem !== undefined ? (req.body.loopItem ? 1 : 0) : Number(existing.loop_item);
  const muted = req.body?.muted !== undefined ? (req.body.muted ? 1 : 0) : Number(existing.muted);
  const volume =
    req.body?.volume !== undefined
      ? Math.max(0, Math.min(1, Number(req.body.volume)))
      : Number(existing.volume);
  const fitMode =
    req.body?.fitMode === 'contain' || req.body?.fitMode === 'cover'
      ? req.body.fitMode
      : String(existing.fit_mode);
  const isActive =
    req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : Number(existing.is_active);
  let textConfigJson = existing.text_config_json ? String(existing.text_config_json) : null;
  if (req.body?.textConfig !== undefined) {
    const sanitizedText = sanitizeTextConfig(req.body.textConfig);
    if (!sanitizedText) {
      res.status(400).json({ error: 'Valid text configuration with non-empty content is required.' });
      return;
    }
    textConfigJson = JSON.stringify(sanitizedText);
  }
  const playlistSlot =
    req.body?.playlistSlot !== undefined
      ? sanitizePlaylistSlot(req.body.playlistSlot)
      : String(existing.playlist_slot);

  db.prepare(
    `UPDATE media_items
     SET title = ?, duration_sec = ?, loop_item = ?, muted = ?, volume = ?,
         fit_mode = ?, text_config_json = ?, is_active = ?, playlist_slot = ?
     WHERE id = ?`
  ).run(
    title,
    durationSec,
    loopItem,
    muted,
    volume,
    fitMode,
    textConfigJson,
    isActive,
    playlistSlot,
    id
  );

  const updated = db.prepare('SELECT * FROM media_items WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate([String(existing.device_id)], 'media:updated');
  res.json({ item: mapMediaRow(updated) });
});

app.post('/api/media/:id/move', requireAdmin, (req, res) => {
  const id = req.params.id;
  const targetSectionIndex = Number(req.body?.targetSectionIndex);
  if (![0, 1, 2].includes(targetSectionIndex)) {
    res.status(400).json({ error: 'Target section must be 0, 1, or 2.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM media_items WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Media item not found.' });
    return;
  }

  const deviceId = String(existing.device_id);
  const targetSlot = req.body?.targetSlot
    ? sanitizePlaylistSlot(req.body.targetSlot)
    : String(existing.playlist_slot);

  const maxOrder = db
    .prepare(
      'SELECT COALESCE(MAX(order_index), -1) as maxOrder FROM media_items WHERE device_id = ? AND section_index = ? AND playlist_slot = ?'
    )
    .get(deviceId, targetSectionIndex, targetSlot) as { maxOrder: number };

  db.prepare(
    'UPDATE media_items SET section_index = ?, playlist_slot = ?, order_index = ? WHERE id = ?'
  ).run(targetSectionIndex, targetSlot, maxOrder.maxOrder + 1, id);

  const updated = db.prepare('SELECT * FROM media_items WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate([deviceId], 'media:moved');
  res.json({ item: mapMediaRow(updated) });
});

app.post('/api/media/reorder', requireAdmin, (req, res) => {
  const deviceId = String(req.body?.deviceId ?? '');
  const orderedIds = Array.isArray(req.body?.orderedIds) ? (req.body.orderedIds as string[]) : [];

  const tx = db.transaction(() => {
    const stmt = db.prepare('UPDATE media_items SET order_index = ? WHERE id = ? AND device_id = ?');
    orderedIds.forEach((itemId, idx) => {
      stmt.run(idx, itemId, deviceId);
    });
  });

  tx();
  broadcastManifestUpdate([deviceId], 'media:reordered');
  res.json({ ok: true });
});

app.delete('/api/media/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT device_id, url FROM media_items WHERE id = ?').get(id) as
    | { device_id: string; url: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Media item not found.' });
    return;
  }

  db.prepare('DELETE FROM media_items WHERE id = ?').run(id);
  // Only delete uploaded file if no other media item or ad references it
  if (existing.url && existing.url.startsWith('/api/uploads/')) {
    const refsMedia = (
      db.prepare('SELECT COUNT(*) as c FROM media_items WHERE url = ?').get(existing.url) as {
        c: number;
      }
    ).c;
    const refsAds = (
      db.prepare('SELECT COUNT(*) as c FROM advertisements WHERE media_url = ?').get(existing.url) as {
        c: number;
      }
    ).c;
    if (refsMedia === 0 && refsAds === 0) {
      deleteUploadedFileIfLocal(existing.url);
    }
  }

  broadcastManifestUpdate([existing.device_id], 'media:deleted');
  res.json({ ok: true });
});

// ============================================================================
// Admin Routes: Announcements
// ============================================================================

app.get('/api/announcements', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT * FROM announcements ORDER BY created_at DESC').all() as Record<
    string,
    unknown
  >[];
  res.json({ announcements: rows.map(mapAnnouncementRow) });
});

app.post('/api/announcements', requireAdmin, (req, res) => {
  const title = (String(req.body?.title ?? '').trim() || 'Announcement').slice(0, 120);
  const message = String(req.body?.message ?? '').trim().slice(0, 2000);
  if (!message) {
    res.status(400).json({ error: 'Announcement message is required.' });
    return;
  }

  const id = newId('ann');
  const deviceId = String(req.body?.deviceId ?? 'all').slice(0, 64);
  const sectionIndex = [-1, 0, 1, 2].includes(Number(req.body?.sectionIndex))
    ? Number(req.body.sectionIndex)
    : -1;
  const mode = req.body?.mode === 'fixed' ? 'fixed' : 'ticker';
  const fontSize = Math.max(12, Math.min(64, Number(req.body?.fontSize ?? 18) || 18));
  const textColor = sanitizeHexColor(req.body?.textColor, '#FFFFFF');
  const bgColor = sanitizeHexColor(req.body?.bgColor, '#0F172A');
  const scrollSpeed = Math.max(1, Math.min(10, Number(req.body?.scrollSpeed ?? 5) || 5));
  const startAt = req.body?.startAt ? String(req.body.startAt).slice(0, 40) : null;
  const endAt = req.body?.endAt ? String(req.body.endAt).slice(0, 40) : null;
  const isActive = req.body?.isActive === false ? 0 : 1;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO announcements (
      id, device_id, section_index, title, message, mode, font_size,
      text_color, bg_color, scroll_speed, start_at, end_at, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    deviceId,
    sectionIndex,
    title,
    message,
    mode,
    fontSize,
    textColor,
    bgColor,
    scrollSpeed,
    startAt,
    endAt,
    isActive,
    now
  );

  const created = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate(deviceId === 'all' ? 'all' : [deviceId], 'announcement:created');
  res.status(201).json({ announcement: mapAnnouncementRow(created) });
});

app.patch('/api/announcements/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Announcement not found.' });
    return;
  }

  const deviceId =
    req.body?.deviceId !== undefined
      ? String(req.body.deviceId).slice(0, 64)
      : String(existing.device_id);
  const sectionIndex =
    req.body?.sectionIndex !== undefined && [-1, 0, 1, 2].includes(Number(req.body.sectionIndex))
      ? Number(req.body.sectionIndex)
      : Number(existing.section_index);
  const title =
    req.body?.title !== undefined
      ? String(req.body.title).trim().slice(0, 120)
      : String(existing.title);
  const message =
    req.body?.message !== undefined
      ? String(req.body.message).trim().slice(0, 2000)
      : String(existing.message);
  const mode =
    req.body?.mode === 'fixed' || req.body?.mode === 'ticker'
      ? req.body.mode
      : String(existing.mode);
  const fontSize =
    req.body?.fontSize !== undefined
      ? Math.max(12, Math.min(64, Number(req.body.fontSize) || 18))
      : Number(existing.font_size);
  const textColor =
    req.body?.textColor !== undefined
      ? sanitizeHexColor(req.body.textColor, String(existing.text_color))
      : String(existing.text_color);
  const bgColor =
    req.body?.bgColor !== undefined
      ? sanitizeHexColor(req.body.bgColor, String(existing.bg_color))
      : String(existing.bg_color);
  const scrollSpeed =
    req.body?.scrollSpeed !== undefined
      ? Math.max(1, Math.min(10, Number(req.body.scrollSpeed) || 5))
      : Number(existing.scroll_speed);
  const startAt =
    req.body?.startAt !== undefined
      ? req.body.startAt
        ? String(req.body.startAt).slice(0, 40)
        : null
      : existing.start_at
        ? String(existing.start_at)
        : null;
  const endAt =
    req.body?.endAt !== undefined
      ? req.body.endAt
        ? String(req.body.endAt).slice(0, 40)
        : null
      : existing.end_at
        ? String(existing.end_at)
        : null;
  const isActive =
    req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : Number(existing.is_active);

  db.prepare(
    `UPDATE announcements
     SET device_id = ?, section_index = ?, title = ?, message = ?, mode = ?,
         font_size = ?, text_color = ?, bg_color = ?, scroll_speed = ?,
         start_at = ?, end_at = ?, is_active = ?
     WHERE id = ?`
  ).run(
    deviceId,
    sectionIndex,
    title,
    message,
    mode,
    fontSize,
    textColor,
    bgColor,
    scrollSpeed,
    startAt,
    endAt,
    isActive,
    id
  );

  const updated = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate('all', 'announcement:updated');
  res.json({ announcement: mapAnnouncementRow(updated) });
});

app.delete('/api/announcements/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM announcements WHERE id = ?').run(req.params.id);
  broadcastManifestUpdate('all', 'announcement:deleted');
  res.json({ ok: true });
});

// ============================================================================
// Admin Routes: Time-of-Day Schedules
// ============================================================================

app.post('/api/schedules', requireAdmin, (req, res) => {
  const deviceId = String(req.body?.deviceId ?? '').trim();
  const name = String(req.body?.name ?? '').trim().slice(0, 100);
  const playlistSlot = sanitizePlaylistSlot(req.body?.playlistSlot ?? 'morning');
  const startTime = String(req.body?.startTime ?? '06:00').trim();
  const endTime = String(req.body?.endTime ?? '12:00').trim();
  const daysOfWeek = sanitizeDaysOfWeek(req.body?.daysOfWeek);

  if (!deviceId || !name) {
    res.status(400).json({ error: 'Display and schedule name are required.' });
    return;
  }
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
    res.status(400).json({ error: 'Start and end times must use HH:MM 24-hour format.' });
    return;
  }

  const id = newId('sched');
  db.prepare(
    `INSERT INTO schedules (id, device_id, name, playlist_slot, start_time, end_time, days_of_week_json, is_enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(id, deviceId, name, playlistSlot, startTime, endTime, JSON.stringify(daysOfWeek));

  const created = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate([deviceId], 'schedule:created');
  res.status(201).json({ schedule: mapScheduleRow(created) });
});

app.patch('/api/schedules/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Schedule not found.' });
    return;
  }

  const name =
    req.body?.name !== undefined
      ? (String(req.body.name).trim() || String(existing.name)).slice(0, 100)
      : String(existing.name);
  const playlistSlot =
    req.body?.playlistSlot !== undefined
      ? sanitizePlaylistSlot(req.body.playlistSlot)
      : String(existing.playlist_slot);
  const startTime =
    req.body?.startTime !== undefined ? String(req.body.startTime).trim() : String(existing.start_time);
  const endTime =
    req.body?.endTime !== undefined ? String(req.body.endTime).trim() : String(existing.end_time);
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
    res.status(400).json({ error: 'Start and end times must use HH:MM 24-hour format.' });
    return;
  }
  const daysJson = Array.isArray(req.body?.daysOfWeek)
    ? JSON.stringify(sanitizeDaysOfWeek(req.body.daysOfWeek))
    : String(existing.days_of_week_json);
  const isEnabled =
    req.body?.isEnabled !== undefined ? (req.body.isEnabled ? 1 : 0) : Number(existing.is_enabled);

  db.prepare(
    `UPDATE schedules
     SET name = ?, playlist_slot = ?, start_time = ?, end_time = ?,
         days_of_week_json = ?, is_enabled = ?
     WHERE id = ?`
  ).run(name, playlistSlot, startTime, endTime, daysJson, isEnabled, id);

  const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  broadcastManifestUpdate([String(existing.device_id)], 'schedule:updated');
  res.json({ schedule: mapScheduleRow(updated) });
});

app.delete('/api/schedules/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT device_id FROM schedules WHERE id = ?').get(req.params.id) as
    | { device_id: string }
    | undefined;
  db.prepare('DELETE FROM schedules WHERE id = ?').run(req.params.id);
  if (existing) {
    broadcastManifestUpdate([existing.device_id], 'schedule:deleted');
  }
  res.json({ ok: true });
});

// ============================================================================
// Admin Routes: Remote Advertisement Management & Reporting
// ============================================================================

app.get('/api/ads', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT * FROM advertisements ORDER BY updated_at DESC').all() as Record<
    string,
    unknown
  >[];
  res.json({ advertisements: rows.map(enrichAdvertisement) });
});

app.post('/api/ads', requireAdmin, (req, res) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 120);
  const type =
    req.body?.type === 'video' || req.body?.type === 'text' ? req.body.type : 'image';
  const mediaUrl = req.body?.mediaUrl ? String(req.body.mediaUrl).trim() : null;
  const mimeType = req.body?.mimeType ? String(req.body.mimeType).slice(0, 64) : null;
  const textConfig = type === 'text' ? sanitizeTextConfig(req.body?.textConfig) : null;
  const placement = sanitizePlacement(req.body?.placement ?? 'fullscreen');
  const targetDeviceIds =
    Array.isArray(req.body?.targetDeviceIds) && req.body.targetDeviceIds.length > 0
      ? req.body.targetDeviceIds.slice(0, 100).map((d: unknown) => String(d).slice(0, 64))
      : ['all'];
  const startAt = String(req.body?.startAt ?? new Date().toISOString()).slice(0, 40);
  const endAt = String(
    req.body?.endAt ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  ).slice(0, 40);
  const durationSec = Math.max(3, Math.min(300, Number(req.body?.durationSec ?? 12) || 12));
  const frequencyMinutes = Math.max(0, Math.min(1440, Number(req.body?.frequencyMinutes ?? 10) || 0));
  const daysOfWeek = sanitizeDaysOfWeek(req.body?.daysOfWeek);
  const publishNow = Boolean(req.body?.publishNow);

  if (!name) {
    res.status(400).json({ error: 'Advertisement name is required.' });
    return;
  }
  if (type !== 'text' && !isSafeMediaUrl(mediaUrl)) {
    res.status(400).json({ error: 'Please upload a valid image or video for this advertisement.' });
    return;
  }
  if (type === 'text' && !textConfig) {
    res.status(400).json({ error: 'Text advertisement content is required.' });
    return;
  }

  const id = newId('ad');
  const now = new Date().toISOString();
  const status = publishNow ? 'published' : 'draft';

  db.prepare(
    `INSERT INTO advertisements (
      id, name, type, media_url, mime_type, text_config_json, placement,
      target_device_ids_json, status, start_at, end_at, duration_sec,
      frequency_minutes, days_of_week_json, published_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    type,
    mediaUrl,
    mimeType,
    textConfig ? JSON.stringify(textConfig) : null,
    placement,
    JSON.stringify(targetDeviceIds),
    status,
    startAt,
    endAt,
    durationSec,
    frequencyMinutes,
    JSON.stringify(daysOfWeek),
    publishNow ? now : null,
    now,
    now
  );

  let notifiedDevices: string[] = [];
  if (publishNow) {
    markAdSyncPending(id, targetDeviceIds);
    notifiedDevices = broadcastManifestUpdate(targetDeviceIds, 'ad:published');
  }

  const row = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  res.status(201).json({
    advertisement: enrichAdvertisement(row),
    notifiedDevices,
  });
});

function markAdSyncPending(adId: string, targetDeviceIds: string[]): void {
  const targetIds = targetDeviceIds.includes('all')
    ? (db.prepare('SELECT id FROM devices').all() as { id: string }[]).map((d) => d.id)
    : targetDeviceIds;

  const upsert = db.prepare(
    `INSERT INTO ad_sync_status (ad_id, device_id, status, synced_at)
     VALUES (?, ?, 'pending', NULL)
     ON CONFLICT(ad_id, device_id) DO UPDATE SET status = 'pending', synced_at = NULL`
  );
  for (const devId of targetIds) {
    upsert.run(adId, devId);
  }
}

app.patch('/api/ads/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Advertisement not found.' });
    return;
  }

  const name =
    req.body?.name !== undefined
      ? (String(req.body.name).trim() || String(existing.name)).slice(0, 120)
      : String(existing.name);
  const type =
    req.body?.type === 'image' || req.body?.type === 'video' || req.body?.type === 'text'
      ? req.body.type
      : String(existing.type);
  const mediaUrl =
    req.body?.mediaUrl !== undefined
      ? req.body.mediaUrl
        ? String(req.body.mediaUrl).trim()
        : null
      : existing.media_url
        ? String(existing.media_url)
        : null;
  if (type !== 'text' && !isSafeMediaUrl(mediaUrl)) {
    res.status(400).json({ error: 'Advertisement media URL must be a valid local upload or HTTP(S) URL.' });
    return;
  }
  const mimeType =
    req.body?.mimeType !== undefined
      ? req.body.mimeType
        ? String(req.body.mimeType).slice(0, 64)
        : null
      : existing.mime_type
        ? String(existing.mime_type)
        : null;
  let textConfigJson = existing.text_config_json ? String(existing.text_config_json) : null;
  if (req.body?.textConfig !== undefined) {
    if (req.body.textConfig === null) {
      textConfigJson = null;
    } else {
      const sanitizedText = sanitizeTextConfig(req.body.textConfig);
      if (!sanitizedText) {
        res.status(400).json({ error: 'Text advertisement content is required.' });
        return;
      }
      textConfigJson = JSON.stringify(sanitizedText);
    }
  }
  const placement =
    req.body?.placement !== undefined
      ? sanitizePlacement(req.body.placement)
      : String(existing.placement);
  const targetDeviceIds: string[] = Array.isArray(req.body?.targetDeviceIds)
    ? req.body.targetDeviceIds.slice(0, 100).map((d: unknown) => String(d).slice(0, 64))
    : JSON.parse(String(existing.target_device_ids_json));
  const startAt =
    req.body?.startAt !== undefined
      ? String(req.body.startAt).slice(0, 40)
      : String(existing.start_at);
  const endAt =
    req.body?.endAt !== undefined ? String(req.body.endAt).slice(0, 40) : String(existing.end_at);
  const durationSec =
    req.body?.durationSec !== undefined
      ? Math.max(3, Math.min(300, Number(req.body.durationSec) || 12))
      : Number(existing.duration_sec);
  const frequencyMinutes =
    req.body?.frequencyMinutes !== undefined
      ? Math.max(0, Math.min(1440, Number(req.body.frequencyMinutes) || 0))
      : Number(existing.frequency_minutes);
  const daysOfWeek = Array.isArray(req.body?.daysOfWeek)
    ? sanitizeDaysOfWeek(req.body.daysOfWeek)
    : JSON.parse(String(existing.days_of_week_json));
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE advertisements
     SET name = ?, type = ?, media_url = ?, mime_type = ?, text_config_json = ?,
         placement = ?, target_device_ids_json = ?, start_at = ?, end_at = ?,
         duration_sec = ?, frequency_minutes = ?, days_of_week_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    type,
    mediaUrl,
    mimeType,
    textConfigJson,
    placement,
    JSON.stringify(targetDeviceIds),
    startAt,
    endAt,
    durationSec,
    frequencyMinutes,
    JSON.stringify(daysOfWeek),
    now,
    id
  );

  if (existing.status === 'published') {
    markAdSyncPending(id, targetDeviceIds);
    broadcastManifestUpdate('all', 'ad:updated');
  }

  const updated = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  res.json({ advertisement: enrichAdvertisement(updated) });
});

app.post('/api/ads/:id/publish', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Advertisement not found.' });
    return;
  }

  const now = new Date().toISOString();
  const targetDeviceIds: string[] = JSON.parse(String(existing.target_device_ids_json));
  db.prepare(
    "UPDATE advertisements SET status = 'published', published_at = ?, updated_at = ? WHERE id = ?"
  ).run(now, now, id);

  markAdSyncPending(id, targetDeviceIds);
  const notifiedDevices = broadcastManifestUpdate(targetDeviceIds, 'ad:published');

  const updated = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  res.json({
    advertisement: enrichAdvertisement(updated),
    notifiedDevices,
    message:
      notifiedDevices.length > 0
        ? `Published and pushed to ${notifiedDevices.length} connected display(s).`
        : 'Published. Waiting for target display(s) to come online and sync.',
  });
});

app.post('/api/ads/:id/pause', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT id FROM advertisements WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Advertisement not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE advertisements SET status = 'paused', updated_at = ? WHERE id = ?").run(
    now,
    id
  );
  broadcastManifestUpdate('all', 'ad:paused');
  const updated = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  res.json({ advertisement: enrichAdvertisement(updated) });
});

app.post('/api/ads/:id/resume', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Advertisement not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE advertisements SET status = 'published', updated_at = ? WHERE id = ?").run(
    now,
    id
  );
  const targetDeviceIds: string[] = JSON.parse(String(existing.target_device_ids_json));
  broadcastManifestUpdate(targetDeviceIds, 'ad:resumed');
  const updated = db.prepare('SELECT * FROM advertisements WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  res.json({ advertisement: enrichAdvertisement(updated) });
});

app.delete('/api/ads/:id', requireAdmin, (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT media_url FROM advertisements WHERE id = ?').get(id) as
    | { media_url: string | null }
    | undefined;
  db.prepare('DELETE FROM advertisements WHERE id = ?').run(id);
  if (existing?.media_url && existing.media_url.startsWith('/api/uploads/')) {
    const refsAds = (
      db
        .prepare('SELECT COUNT(*) as c FROM advertisements WHERE media_url = ?')
        .get(existing.media_url) as { c: number }
    ).c;
    const refsMedia = (
      db
        .prepare('SELECT COUNT(*) as c FROM media_items WHERE url = ?')
        .get(existing.media_url) as { c: number }
    ).c;
    if (refsAds === 0 && refsMedia === 0) {
      deleteUploadedFileIfLocal(existing.media_url);
    }
  }
  broadcastManifestUpdate('all', 'ad:deleted');
  res.json({ ok: true });
});

app.get('/api/reports/ads', requireAdmin, (_req, res) => {
  res.json({ rows: buildAdReportRows() });
});

// ============================================================================
// TV Device Pairing, Manifest, Sync Confirmation & Playback Audit Routes
// ============================================================================

app.post('/api/tv/pair', pairRateLimit, (req, res) => {
  const pairingCode = String(req.body?.pairingCode ?? '')
    .trim()
    .toUpperCase();
  if (!pairingCode || pairingCode.length < 4 || pairingCode.length > 16) {
    res.status(400).json({ error: 'Please enter a valid device pairing code.' });
    return;
  }

  const devRow = db
    .prepare('SELECT * FROM devices WHERE UPPER(pairing_code) = ?')
    .get(pairingCode) as Record<string, unknown> | undefined;

  if (!devRow) {
    res.status(404).json({ error: 'Pairing code not recognized. Check the Admin Dashboard.' });
    return;
  }

  pairLimiter.reset(`tv-pair:${getClientIp(req)}`);
  const deviceId = String(devRow.id);
  const deviceToken = generateOpaqueToken();
  const tokenHash = hashToken(deviceToken);
  const now = new Date().toISOString();

  db.prepare(
    'UPDATE devices SET device_token_hash = ?, last_seen_at = ?, last_sync_at = ? WHERE id = ?'
  ).run(tokenHash, now, now, deviceId);

  const manifest = buildTvManifest(deviceId);
  broadcastToAdmins({ type: 'tv:paired', deviceId, timestamp: now });

  res.json({
    deviceId,
    deviceToken,
    manifest,
  });
});

app.get('/api/tv/manifest', requireTvDevice, (req, res) => {
  const device = (req as express.Request & { tvDevice: Device }).tvDevice;
  const now = new Date().toISOString();
  db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, device.id);
  const manifest = buildTvManifest(device.id);
  res.json({ manifest });
});

app.post('/api/tv/sync-ack', requireTvDevice, (req, res) => {
  const device = (req as express.Request & { tvDevice: Device }).tvDevice;
  const adIds: string[] = Array.isArray(req.body?.adIds)
    ? req.body.adIds.slice(0, 200).map((id: unknown) => String(id).slice(0, 64))
    : [];
  const now = new Date().toISOString();

  db.prepare('UPDATE devices SET last_sync_at = ?, last_seen_at = ? WHERE id = ?').run(
    now,
    now,
    device.id
  );

  const upsert = db.prepare(
    `INSERT INTO ad_sync_status (ad_id, device_id, status, synced_at)
     VALUES (?, ?, 'synced', ?)
     ON CONFLICT(ad_id, device_id) DO UPDATE SET status = 'synced', synced_at = excluded.synced_at`
  );
  for (const adId of adIds) {
    const adExists = db.prepare('SELECT id FROM advertisements WHERE id = ?').get(adId);
    if (adExists) {
      upsert.run(adId, device.id, now);
    }
  }

  broadcastToAdmins({
    type: 'tv:sync-ack',
    deviceId: device.id,
    adIds,
    syncedAt: now,
  });

  res.json({ ok: true, syncedAt: now });
});

app.post('/api/tv/playback-event', requireTvDevice, (req, res) => {
  const device = (req as express.Request & { tvDevice: Device }).tvDevice;
  const rawEvents: PlaybackEventPayload[] = Array.isArray(req.body?.events)
    ? req.body.events
    : req.body?.adId
      ? [req.body as PlaybackEventPayload]
      : [];

  if (rawEvents.length === 0) {
    res.status(400).json({ error: 'No playback events provided.' });
    return;
  }
  if (rawEvents.length > 100) {
    res.status(400).json({ error: 'A maximum of 100 playback events may be submitted per batch.' });
    return;
  }

  const insertLog = db.prepare(
    `INSERT INTO ad_playback_logs (id, ad_id, device_id, started_at, completed_at, duration_sec, placement)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  let recorded = 0;
  const tx = db.transaction(() => {
    for (const ev of rawEvents) {
      if (!ev.adId) continue;
      const adId = String(ev.adId).slice(0, 64);
      const adExists = db.prepare('SELECT id FROM advertisements WHERE id = ?').get(adId);
      if (!adExists) continue;
      insertLog.run(
        newId('play'),
        adId,
        device.id,
        String(ev.startedAt || new Date().toISOString()).slice(0, 40),
        String(ev.completedAt || new Date().toISOString()).slice(0, 40),
        Math.max(1, Math.min(3600, Number(ev.durationSec) || 1)),
        sanitizePlacement(ev.placement || 'fullscreen')
      );
      recorded += 1;
    }
  });

  tx();

  if (recorded > 0) {
    broadcastToAdmins({
      type: 'tv:playback-event',
      deviceId: device.id,
      recorded,
      timestamp: new Date().toISOString(),
    });
  }

  res.status(201).json({ ok: true, recorded });
});

// Safe API error handler (prevents malformed JSON or runtime errors from leaking stack traces)
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ): void => {
    if (!err) {
      next();
      return;
    }
    const maybeErr = err as { type?: string; status?: number };
    if (maybeErr.type === 'entity.parse.failed' || (err instanceof SyntaxError && maybeErr.status === 400)) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (maybeErr.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    next(err);
  }
);

// ============================================================================
// HTTP Server + WebSocket Server + Vite / Static Asset Integration
// ============================================================================

async function startServer() {
  const server = http.createServer(app);

  // Attach WebSocket server on /ws with same-origin enforcement & in-band token auth
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 64 * 1024,
    verifyClient: (info, done) => {
      const allowed = isSameOriginWebSocket(
        info.req.headers.origin,
        info.req.headers.host,
        info.req.headers['x-forwarded-host']
      );
      if (!allowed) {
        done(false, 403, 'Forbidden WebSocket origin');
        return;
      }
      done(true);
    },
  });

  wss.on('connection', (ws) => {
    let authenticated = false;
    let clientRole: 'admin' | 'tv' | null = null;
    let boundDeviceId: string | null = null;

    const authTimeout = setTimeout(() => {
      if (!authenticated) {
        ws.close(4401, 'Authentication timeout');
      }
    }, 5000);

    ws.on('message', (raw) => {
      let msg: {
        type?: string;
        role?: string;
        token?: string;
        playingAdIds?: string[];
      };
      try {
        msg = JSON.parse(raw.toString()) as typeof msg;
      } catch {
        if (!authenticated) {
          ws.close(4400, 'Malformed authentication message');
        }
        return;
      }

      if (!authenticated) {
        if (msg.type !== 'auth' || typeof msg.token !== 'string' || !msg.token) {
          ws.close(4401, 'Authentication required');
          return;
        }

        if (msg.role === 'admin') {
          const user = resolveAdminByToken(msg.token);
          if (!user) {
            ws.close(4401, 'Unauthorized admin token');
            return;
          }
          authenticated = true;
          clientRole = 'admin';
          clearTimeout(authTimeout);
          adminSockets.add(ws);
          sendJson(ws, {
            type: 'connected',
            role: 'admin',
            onlineDeviceIds: Array.from(getOnlineDeviceIds()),
          });
          return;
        }

        if (msg.role === 'tv') {
          const device = resolveDeviceByToken(msg.token);
          if (!device) {
            ws.close(4401, 'Unauthorized TV device token');
            return;
          }
          authenticated = true;
          clientRole = 'tv';
          boundDeviceId = device.id;
          clearTimeout(authTimeout);

          if (!tvSockets.has(boundDeviceId)) {
            tvSockets.set(boundDeviceId, new Set());
          }
          tvSockets.get(boundDeviceId)!.add(ws);

          const now = new Date().toISOString();
          db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, boundDeviceId);

          sendJson(ws, { type: 'connected', role: 'tv', deviceId: boundDeviceId });
          broadcastToAdmins({
            type: 'tv:presence',
            deviceId: boundDeviceId,
            isOnline: true,
            timestamp: now,
          });
          return;
        }

        ws.close(4400, 'Invalid WebSocket role');
        return;
      }

      if (clientRole === 'tv' && boundDeviceId && msg.type === 'tv:heartbeat') {
        const playing = Array.isArray(msg.playingAdIds)
          ? msg.playingAdIds.slice(0, 50).map((id) => String(id).slice(0, 64))
          : [];
        tvPlayingAds.set(boundDeviceId, playing);
        db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          boundDeviceId
        );
        broadcastToAdmins({
          type: 'tv:playing-ads',
          deviceId: boundDeviceId,
          playingAdIds: playing,
        });
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (clientRole === 'admin') {
        adminSockets.delete(ws);
      } else if (clientRole === 'tv' && boundDeviceId) {
        const set = tvSockets.get(boundDeviceId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            tvSockets.delete(boundDeviceId);
            tvPlayingAds.delete(boundDeviceId);
            broadcastToAdmins({
              type: 'tv:presence',
              deviceId: boundDeviceId,
              isOnline: false,
              timestamp: new Date().toISOString(),
            });
          }
        }
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ScreenCraft server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ScreenCraft server:', err);
  process.exit(1);
});
