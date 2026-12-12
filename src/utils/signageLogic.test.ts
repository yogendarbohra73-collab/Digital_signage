import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLayoutPreset,
  getNextPlaylistIndex,
  getPresetWidths,
  getSectionPlaylist,
  isAdvertisementDue,
  isAdvertisementEligible,
  isAnnouncementActiveAt,
  isSafeMediaUrl,
  normalizeSectionWidths,
  resolveActivePlaylistSlot,
} from './signageLogic';
import type {
  Advertisement,
  Announcement,
  MediaItem,
  PlaylistSchedule,
} from '../types/signage';

test('preset widths return exact divisions for all 6 predefined layouts', () => {
  assert.deepEqual(getPresetWidths('45-45-10'), [45, 45, 10]);
  assert.deepEqual(getPresetWidths('50-30-20'), [50, 30, 20]);
  assert.deepEqual(getPresetWidths('33-33-34'), [33, 33, 34]);
  assert.deepEqual(getPresetWidths('60-40'), [60, 40, 0]);
  assert.deepEqual(getPresetWidths('70-30'), [70, 30, 0]);
  assert.deepEqual(getPresetWidths('100'), [100, 0, 0]);
});

test('normalizeSectionWidths scales custom inputs cleanly to 100%', () => {
  assert.deepEqual(normalizeSectionWidths([45, 45, 10]), [45, 45, 10]);
  assert.deepEqual(normalizeSectionWidths([50, 50, 50]), [34, 33, 33]);
  assert.deepEqual(normalizeSectionWidths([0, 0, 0]), [100, 0, 0]);
  assert.equal(detectLayoutPreset([60, 40, 0]), '60-40');
  assert.equal(detectLayoutPreset([40, 40, 20]), 'custom');
});

test('resolveActivePlaylistSlot switches between Morning, Afternoon, Evening, and Default', () => {
  const schedules: PlaylistSchedule[] = [
    {
      id: 's1',
      deviceId: 'd1',
      name: 'Morning Playlist',
      playlistSlot: 'morning',
      startTime: '06:00',
      endTime: '12:00',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      isEnabled: true,
    },
    {
      id: 's2',
      deviceId: 'd1',
      name: 'Afternoon Playlist',
      playlistSlot: 'afternoon',
      startTime: '12:00',
      endTime: '17:00',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      isEnabled: true,
    },
    {
      id: 's3',
      deviceId: 'd1',
      name: 'Evening Playlist',
      playlistSlot: 'evening',
      startTime: '17:00',
      endTime: '22:00',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      isEnabled: true,
    },
  ];

  assert.equal(resolveActivePlaylistSlot(schedules, new Date(2026, 5, 10, 8, 30)).slot, 'morning');
  assert.equal(resolveActivePlaylistSlot(schedules, new Date(2026, 5, 10, 14, 15)).slot, 'afternoon');
  assert.equal(resolveActivePlaylistSlot(schedules, new Date(2026, 5, 10, 19, 0)).slot, 'evening');
  assert.equal(resolveActivePlaylistSlot(schedules, new Date(2026, 5, 10, 23, 30)).slot, 'default');
});

test('getSectionPlaylist falls back to default slot when scheduled slot is empty', () => {
  const items: MediaItem[] = [
    {
      id: 'm1',
      deviceId: 'd1',
      sectionIndex: 0,
      playlistSlot: 'default',
      orderIndex: 1,
      type: 'image',
      title: 'Default Slide B',
      url: '/src/assets/images/test.jpg',
      mimeType: 'image/jpeg',
      fileSize: 1024,
      durationSec: 10,
      loopItem: false,
      muted: true,
      volume: 0.8,
      fitMode: 'cover',
      textConfig: null,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'm2',
      deviceId: 'd1',
      sectionIndex: 0,
      playlistSlot: 'default',
      orderIndex: 0,
      type: 'image',
      title: 'Default Slide A',
      url: '/src/assets/images/test2.jpg',
      mimeType: 'image/jpeg',
      fileSize: 1024,
      durationSec: 10,
      loopItem: false,
      muted: true,
      volume: 0.8,
      fitMode: 'cover',
      textConfig: null,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const resolved = getSectionPlaylist(items, 0, 'evening');
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].id, 'm2');
  assert.equal(resolved[1].id, 'm1');
});

test('getNextPlaylistIndex handles looping and non-looping cleanly', () => {
  assert.equal(getNextPlaylistIndex(0, 3, true), 1);
  assert.equal(getNextPlaylistIndex(2, 3, true), 0);
  assert.equal(getNextPlaylistIndex(2, 3, false), null);
  assert.equal(getNextPlaylistIndex(0, 1, true), 0);
  assert.equal(getNextPlaylistIndex(0, 0, true), null);
});

test('advertisement scheduling checks status, target TV, date range, day-of-week, and frequency', () => {
  const ad: Advertisement = {
    id: 'ad-1',
    name: 'Morning Promo',
    type: 'image',
    mediaUrl: '/src/assets/images/promo.jpg',
    mimeType: 'image/jpeg',
    textConfig: null,
    placement: 'fullscreen',
    targetDeviceIds: ['tv-1'],
    status: 'published',
    startAt: '2026-06-01T09:00:00.000Z',
    endAt: '2026-06-30T21:00:00.000Z',
    durationSec: 15,
    frequencyMinutes: 10,
    daysOfWeek: [1, 2, 3, 4, 5], // Mon-Fri
    publishedAt: '2026-06-01T08:00:00.000Z',
    createdAt: '2026-06-01T08:00:00.000Z',
    updatedAt: '2026-06-01T08:00:00.000Z',
  };

  // Wednesday June 10, 2026 12:00 UTC
  const wedNoon = new Date('2026-06-10T12:00:00.000Z');
  // Sunday June 14, 2026 12:00 UTC
  const sunNoon = new Date('2026-06-14T12:00:00.000Z');

  assert.equal(isAdvertisementEligible(ad, 'tv-1', wedNoon), true);
  assert.equal(isAdvertisementEligible(ad, 'tv-2', wedNoon), false);
  assert.equal(isAdvertisementEligible(ad, 'tv-1', sunNoon), false);

  // Frequency check: 5 mins ago -> not due yet; 11 mins ago -> due
  assert.equal(isAdvertisementDue(ad, 'tv-1', wedNoon, wedNoon.getTime() - 5 * 60_000), false);
  assert.equal(isAdvertisementDue(ad, 'tv-1', wedNoon, wedNoon.getTime() - 11 * 60_000), true);
});

test('announcement schedule window & media URL safety validation', () => {
  const ann: Announcement = {
    id: 'a1',
    deviceId: 'all',
    sectionIndex: -1,
    title: 'Notice',
    message: 'Lobby closes at 6 PM',
    mode: 'ticker',
    fontSize: 18,
    textColor: '#ffffff',
    bgColor: '#0f172a',
    scrollSpeed: 5,
    startAt: '2026-06-10T08:00:00.000Z',
    endAt: '2026-06-10T18:00:00.000Z',
    isActive: true,
    createdAt: '2026-06-01T00:00:00.000Z',
  };

  assert.equal(isAnnouncementActiveAt(ann, new Date('2026-06-10T12:00:00.000Z')), true);
  assert.equal(isAnnouncementActiveAt(ann, new Date('2026-06-10T20:00:00.000Z')), false);

  assert.equal(isSafeMediaUrl('/api/uploads/abc.jpg'), true);
  assert.equal(isSafeMediaUrl('/src/assets/images/pic.jpg'), true);
  assert.equal(isSafeMediaUrl('blob:http://localhost:3000/123'), true);
  assert.equal(isSafeMediaUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMediaUrl('data:text/html,<script>alert(1)</script>'), false);
});
