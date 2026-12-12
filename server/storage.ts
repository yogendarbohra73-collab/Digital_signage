import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');

fs.mkdirSync(UPLOADS_DIR, { recursive: true, mode: 0o700 });
try {
  fs.chmodSync(UPLOADS_DIR, 0o700);
} catch {
  // Ignore on filesystems that do not support POSIX chmod
}

export const ALLOWED_MEDIA_MIMES: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/jpeg': { ext: '.jpg', kind: 'image' },
  'image/jpg': { ext: '.jpg', kind: 'image' },
  'image/png': { ext: '.png', kind: 'image' },
  'image/gif': { ext: '.gif', kind: 'image' },
  'image/webp': { ext: '.webp', kind: 'image' },
  'video/mp4': { ext: '.mp4', kind: 'video' },
  'video/webm': { ext: '.webm', kind: 'video' },
  'video/ogg': { ext: '.ogv', kind: 'video' },
  'video/quicktime': { ext: '.mov', kind: 'video' },
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const info = ALLOWED_MEDIA_MIMES[file.mimetype.toLowerCase()];
    const ext = info ? info.ext : '.bin';
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

export const uploadMiddleware = multer({
  storage,
  limits: {
    fileSize: 150 * 1024 * 1024, // 150MB max for HD/4K signage videos
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const mime = file.mimetype.toLowerCase();
    if (!ALLOWED_MEDIA_MIMES[mime]) {
      cb(
        new Error(
          'Unsupported file type. Allowed formats: JPG, JPEG, PNG, GIF, WebP, MP4, WebM, OGG, MOV.'
        )
      );
      return;
    }
    cb(null, true);
  },
});

/**
 * Validates file magic bytes against declared MIME type to guard against
 * spoofed extensions or malicious non-media uploads.
 */
export function validateMediaMagicBytes(filePath: string, mimeType: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead < 4) return false;

    const mime = mimeType.toLowerCase();
    if (mime === 'image/jpeg' || mime === 'image/jpg') {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (mime === 'image/png') {
      return (
        bytesRead >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    }
    if (mime === 'image/gif') {
      return buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
    }
    if (mime === 'image/webp') {
      return (
        bytesRead >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    if (mime === 'video/mp4' || mime === 'video/quicktime') {
      const ftyp = buf.subarray(4, 8).toString('ascii');
      return ftyp === 'ftyp' || ftyp === 'moov' || ftyp === 'mdat' || ftyp === 'wide';
    }
    if (mime === 'video/webm') {
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    }
    if (mime === 'video/ogg') {
      return buf.subarray(0, 4).toString('ascii') === 'OggS';
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

/**
 * Resolves a filename strictly inside UPLOADS_DIR using trailing path.sep boundary check.
 */
export function resolveSafeUploadPath(rawFilename: string): string | null {
  if (!rawFilename || rawFilename.includes('/') || rawFilename.includes('\\') || rawFilename.includes('..')) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, rawFilename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function deleteUploadedFileIfLocal(url: string | null): void {
  if (!url || !url.startsWith('/api/uploads/')) return;
  const filename = url.slice('/api/uploads/'.length);
  const safePath = resolveSafeUploadPath(filename);
  if (safePath && fs.existsSync(safePath)) {
    try {
      fs.unlinkSync(safePath);
    } catch {
      // ignore cleanup errors
    }
  }
}
