import type {
  AdReportRow,
  Advertisement,
  Announcement,
  AuthUser,
  Device,
  MediaItem,
  PlaybackEventPayload,
  PlaylistSchedule,
  SectionSettings,
  TvManifest,
} from '../types/signage';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(String(data.error || `Request failed (${res.status})`), res.status);
  }
  return data as T;
}

export const api = {
  // Auth
  getAuthStatus: () =>
    requestJson<{ initialized: boolean; envConfigured: boolean }>('/api/auth/status'),

  setupAdmin: (payload: { userId: string; displayName: string; password: string }) =>
    requestJson<{ token: string; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { userId: string; password: string }) =>
    requestJson<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: (token: string) =>
    requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, token),

  updatePassword: (
    token: string,
    payload: { currentPassword?: string; newPassword?: string; displayName?: string }
  ) =>
    requestJson<{ ok: boolean; user: AuthUser }>(
      '/api/auth/password',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  // Devices
  getDevices: (token: string) => requestJson<{ devices: Device[] }>('/api/devices', {}, token),

  createDevice: (
    token: string,
    payload: { name: string; location: string; orientation?: string; resolution?: string }
  ) =>
    requestJson<{ device: Device }>(
      '/api/devices',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateDevice: (token: string, deviceId: string, payload: Partial<Device>) =>
    requestJson<{ device: Device }>(
      `/api/devices/${encodeURIComponent(deviceId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  rotatePairingCode: (token: string, deviceId: string, revokeExisting = false) =>
    requestJson<{ device: Device }>(
      `/api/devices/${encodeURIComponent(deviceId)}/rotate-code`,
      { method: 'POST', body: JSON.stringify({ revokeExisting }) },
      token
    ),

  deleteDevice: (token: string, deviceId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE' },
      token
    ),

  getWorkspace: (token: string, deviceId: string) =>
    requestJson<TvManifest>(`/api/devices/${encodeURIComponent(deviceId)}/workspace`, {}, token),

  // Sections & Media
  updateSectionSettings: (
    token: string,
    deviceId: string,
    sectionIndex: number,
    payload: Partial<SectionSettings>
  ) =>
    requestJson<{ sectionSettings: SectionSettings }>(
      `/api/devices/${encodeURIComponent(deviceId)}/sections/${sectionIndex}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  uploadSectionMedia: (
    token: string,
    formData: FormData
  ) =>
    requestJson<{ item: MediaItem }>(
      '/api/media/upload',
      { method: 'POST', body: formData },
      token
    ),

  uploadAdAsset: (token: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('purpose', 'ad');
    return requestJson<{
      asset: {
        url: string;
        mimeType: string;
        fileSize: number;
        type: 'image' | 'video';
        originalName: string;
      };
    }>('/api/media/upload', { method: 'POST', body: fd }, token);
  },

  createTextMedia: (token: string, payload: Record<string, unknown>) =>
    requestJson<{ item: MediaItem }>(
      '/api/media/text',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateMedia: (token: string, mediaId: string, payload: Partial<MediaItem>) =>
    requestJson<{ item: MediaItem }>(
      `/api/media/${encodeURIComponent(mediaId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  moveMedia: (
    token: string,
    mediaId: string,
    targetSectionIndex: 0 | 1 | 2,
    targetSlot?: string
  ) =>
    requestJson<{ item: MediaItem }>(
      `/api/media/${encodeURIComponent(mediaId)}/move`,
      { method: 'POST', body: JSON.stringify({ targetSectionIndex, targetSlot }) },
      token
    ),

  reorderMedia: (token: string, deviceId: string, orderedIds: string[]) =>
    requestJson<{ ok: boolean }>(
      '/api/media/reorder',
      { method: 'POST', body: JSON.stringify({ deviceId, orderedIds }) },
      token
    ),

  deleteMedia: (token: string, mediaId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/media/${encodeURIComponent(mediaId)}`,
      { method: 'DELETE' },
      token
    ),

  // Announcements
  getAnnouncements: (token: string) =>
    requestJson<{ announcements: Announcement[] }>('/api/announcements', {}, token),

  createAnnouncement: (token: string, payload: Record<string, unknown>) =>
    requestJson<{ announcement: Announcement }>(
      '/api/announcements',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateAnnouncement: (token: string, id: string, payload: Record<string, unknown>) =>
    requestJson<{ announcement: Announcement }>(
      `/api/announcements/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  deleteAnnouncement: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/announcements/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  // Schedules
  createSchedule: (token: string, payload: Record<string, unknown>) =>
    requestJson<{ schedule: PlaylistSchedule }>(
      '/api/schedules',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateSchedule: (token: string, id: string, payload: Partial<PlaylistSchedule>) =>
    requestJson<{ schedule: PlaylistSchedule }>(
      `/api/schedules/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  deleteSchedule: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/schedules/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
      token
    ),

  // Advertisements & Reporting
  getAds: (token: string) =>
    requestJson<{ advertisements: Advertisement[] }>('/api/ads', {}, token),

  createAd: (token: string, payload: Record<string, unknown>) =>
    requestJson<{ advertisement: Advertisement; notifiedDevices: string[] }>(
      '/api/ads',
      { method: 'POST', body: JSON.stringify(payload) },
      token
    ),

  updateAd: (token: string, id: string, payload: Record<string, unknown>) =>
    requestJson<{ advertisement: Advertisement }>(
      `/api/ads/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      token
    ),

  publishAd: (token: string, id: string) =>
    requestJson<{ advertisement: Advertisement; notifiedDevices: string[]; message: string }>(
      `/api/ads/${encodeURIComponent(id)}/publish`,
      { method: 'POST' },
      token
    ),

  pauseAd: (token: string, id: string) =>
    requestJson<{ advertisement: Advertisement }>(
      `/api/ads/${encodeURIComponent(id)}/pause`,
      { method: 'POST' },
      token
    ),

  resumeAd: (token: string, id: string) =>
    requestJson<{ advertisement: Advertisement }>(
      `/api/ads/${encodeURIComponent(id)}/resume`,
      { method: 'POST' },
      token
    ),

  deleteAd: (token: string, id: string) =>
    requestJson<{ ok: boolean }>(`/api/ads/${encodeURIComponent(id)}`, { method: 'DELETE' }, token),

  getAdReports: (token: string) =>
    requestJson<{ rows: AdReportRow[] }>('/api/reports/ads', {}, token),

  // TV Device Routes
  pairTv: (pairingCode: string) =>
    requestJson<{ deviceId: string; deviceToken: string; manifest: TvManifest }>('/api/tv/pair', {
      method: 'POST',
      body: JSON.stringify({ pairingCode }),
    }),

  getTvManifest: (deviceToken: string) =>
    requestJson<{ manifest: TvManifest }>('/api/tv/manifest', {}, deviceToken),

  ackTvSync: (deviceToken: string, adIds: string[]) =>
    requestJson<{ ok: boolean; syncedAt: string }>(
      '/api/tv/sync-ack',
      { method: 'POST', body: JSON.stringify({ adIds }) },
      deviceToken
    ),

  logTvPlaybackEvents: (deviceToken: string, events: PlaybackEventPayload[]) =>
    requestJson<{ ok: boolean; recorded: number }>(
      '/api/tv/playback-event',
      { method: 'POST', body: JSON.stringify({ events }) },
      deviceToken
    ),
};
