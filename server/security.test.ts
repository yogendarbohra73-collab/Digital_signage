import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowRateLimiter,
  isSameOriginWebSocket,
  isValidTimeHHMM,
  sanitizeDaysOfWeek,
  sanitizeHexColor,
  sanitizePlacement,
  sanitizePlaylistSlot,
  sanitizeTextConfig,
  sanitizeUploadContentType,
} from './security';
import { resolveSafeUploadPath } from './storage';
import { hashPassword, verifyPassword } from './auth';

test('SlidingWindowRateLimiter blocks brute-force bursts and resets after window', () => {
  const limiter = new SlidingWindowRateLimiter(3, 60_000);
  const t0 = 1_000_000;

  assert.equal(limiter.check('login:1.2.3.4', t0).allowed, true);
  assert.equal(limiter.check('login:1.2.3.4', t0 + 1000).allowed, true);
  assert.equal(limiter.check('login:1.2.3.4', t0 + 2000).allowed, true);

  const blocked = limiter.check('login:1.2.3.4', t0 + 3000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSec >= 57);

  // Different IP is unaffected
  assert.equal(limiter.check('login:5.6.7.8', t0 + 3000).allowed, true);

  // After window elapses, requests are allowed again
  assert.equal(limiter.check('login:1.2.3.4', t0 + 61_000).allowed, true);
});

test('isSameOriginWebSocket blocks cross-site WebSocket origins', () => {
  assert.equal(isSameOriginWebSocket('https://app.example.com', 'app.example.com'), true);
  assert.equal(isSameOriginWebSocket('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(isSameOriginWebSocket('https://evil.attacker.com', 'app.example.com'), false);
  assert.equal(isSameOriginWebSocket('javascript:alert(1)', 'app.example.com'), false);
  assert.equal(
    isSameOriginWebSocket('https://proxy.example.com', '127.0.0.1:3000', 'proxy.example.com'),
    true
  );
});

test('server input sanitizers reject invalid colors, enums, and oversized text', () => {
  assert.equal(sanitizeHexColor('#1a2b3c', '#FFFFFF'), '#1A2B3C');
  assert.equal(sanitizeHexColor('red; background:url(javascript:alert(1))', '#FFFFFF'), '#FFFFFF');
  assert.equal(sanitizePlacement('section-1'), 'section-1');
  assert.equal(sanitizePlacement('__proto__'), 'fullscreen');
  assert.equal(sanitizePlaylistSlot('evening'), 'evening');
  assert.equal(sanitizePlaylistSlot('DROP TABLE'), 'default');
  assert.equal(isValidTimeHHMM('09:30'), true);
  assert.equal(isValidTimeHHMM('25:99'), false);
  assert.deepEqual(sanitizeDaysOfWeek([1, 3, 99, -1, 1]), [1, 3]);

  const sanitized = sanitizeTextConfig({
    content: 'A'.repeat(5000),
    fontSize: 999,
    color: 'expression(alert(1))',
    backgroundColor: '#001122',
    scrollMode: 'invalid',
  });
  assert.ok(sanitized);
  assert.equal(sanitized.content.length, 4000);
  assert.equal(sanitized.fontSize, 120);
  assert.equal(sanitized.color, '#FFFFFF');
  assert.equal(sanitized.backgroundColor, '#001122');
  assert.equal(sanitized.scrollMode, 'none');
});

test('upload path resolver blocks directory traversal payloads', () => {
  assert.equal(resolveSafeUploadPath('../../etc/passwd'), null);
  assert.equal(resolveSafeUploadPath('../signage.db'), null);
  assert.equal(resolveSafeUploadPath('sub/file.jpg'), null);
  assert.equal(resolveSafeUploadPath('..\\windows\\system32'), null);
  assert.ok(resolveSafeUploadPath('550e8400-e29b-41d4-a716-446655440000.jpg'));
  assert.equal(sanitizeUploadContentType('photo.jpg'), 'image/jpeg');
  assert.equal(sanitizeUploadContentType('exploit.html'), 'application/octet-stream');
});

test('scrypt password hashing uses unique salts and verifies accurately', () => {
  const hashA = hashPassword('StrongPass!2026');
  const hashB = hashPassword('StrongPass!2026');
  assert.notEqual(hashA, hashB);
  assert.equal(verifyPassword('StrongPass!2026', hashA), true);
  assert.equal(verifyPassword('WrongPass!2026', hashA), false);
});
