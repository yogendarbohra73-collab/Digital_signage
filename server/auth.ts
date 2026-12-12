import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generatePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

export function verifyEnvAdminCredentials(userId: string, password: string): boolean {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (!envPass) return false;
  const envUser = process.env.ADMIN_USER_ID?.trim() || 'admin';
  const userBufA = Buffer.from(userId.trim());
  const userBufB = Buffer.from(envUser);
  const passBufA = Buffer.from(password);
  const passBufB = Buffer.from(envPass);

  const userMatch =
    userBufA.length === userBufB.length && crypto.timingSafeEqual(userBufA, userBufB);
  const passMatch =
    passBufA.length === passBufB.length && crypto.timingSafeEqual(passBufA, passBufB);
  return userMatch && passMatch;
}
