import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

const SERVER_KEY_FILE = path.join(DATA_DIR, '.server-key');

export function getServerKey(): Buffer {
  const env = process.env.HOMENOTES_SERVER_KEY;
  if (env) {
    const key = Buffer.from(env.trim(), 'hex');
    if (key.length !== 32) throw new Error('HOMENOTES_SERVER_KEY must be 32 bytes, hex-encoded');
    return key;
  }
  if (fs.existsSync(SERVER_KEY_FILE)) {
    const key = fs.readFileSync(SERVER_KEY_FILE);
    if (key.length !== 32) throw new Error('invalid server key file');
    return key;
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SERVER_KEY_FILE, key, { mode: 0o600 });
  try { fs.chmodSync(SERVER_KEY_FILE, 0o600); } catch {}
  return key;
}

export function encryptWithServerKey(data: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getServerKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  return `sk1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptWithServerKey(envelope: string): Buffer {
  const parts = String(envelope || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'sk1') throw new Error('bad server-key envelope');
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('bad server-key envelope');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getServerKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
