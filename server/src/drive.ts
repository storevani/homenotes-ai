// Storage providers for backups (Phase D).
//
// - LocalProvider: files under DATA_DIR/backups (always available).
// - GoogleDriveProvider: Google Drive API over fetch, OAuth2 with the
//   least-privilege `drive.file` scope (only files this app created).
//   NOT tested against a real Google account in Phase D (no credentials
//   were requested or used); see docs/TEST-REPORT-phase-d.md. Tokens and
//   client secrets are stored server-key-encrypted in `settings`, never
//   in a backup file and never in Git.
// - FakeDriveProvider: in-memory provider used by tests only.
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, sha256Hex } from './backup.js';

export interface DriveFileInfo { id: string; name: string; size: number; createdAt: string; }
export interface StorageProvider {
  name: string;
  upload(fileName: string, data: Buffer): Promise<string>;
  download(remoteId: string): Promise<Buffer>;
  verifyUpload?(remoteId: string, data: Buffer): Promise<boolean>;
  list(): Promise<DriveFileInfo[]>;
  remove(remoteId: string): Promise<void>;
}

export class LocalProvider implements StorageProvider {
  name = 'local';
  constructor(private dir: string = BACKUP_DIR) { fs.mkdirSync(dir, { recursive: true }); }
  async upload(fileName: string, data: Buffer): Promise<string> {
    const safe = path.basename(fileName);
    fs.writeFileSync(path.join(this.dir, safe), data, { mode: 0o600 });
    return safe;
  }
  async download(remoteId: string): Promise<Buffer> {
    return fs.readFileSync(path.join(this.dir, path.basename(remoteId)));
  }
  async list(): Promise<DriveFileInfo[]> {
    return fs.readdirSync(this.dir)
      .filter((f) => f.endsWith('.hnbak'))
      .map((f) => {
        const st = fs.statSync(path.join(this.dir, f));
        return { id: f, name: f, size: st.size, createdAt: st.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async remove(remoteId: string): Promise<void> {
    try { fs.unlinkSync(path.join(this.dir, path.basename(remoteId))); } catch {}
  }
}

export class FakeDriveProvider implements StorageProvider {
  name = 'fake-drive';
  private files = new Map<string, { name: string; data: Buffer; createdAt: string }>();
  async upload(fileName: string, data: Buffer): Promise<string> {
    const id = `fake-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.files.set(id, { name: fileName, data: Buffer.from(data), createdAt: new Date().toISOString() });
    return id;
  }
  async download(remoteId: string): Promise<Buffer> {
    const f = this.files.get(remoteId);
    if (!f) throw new Error('fake drive file not found');
    return Buffer.from(f.data);
  }
  async list(): Promise<DriveFileInfo[]> {
    return [...this.files.entries()].map(([id, f]) => ({ id, name: f.name, size: f.data.length, createdAt: f.createdAt }));
  }
  async remove(remoteId: string): Promise<void> { this.files.delete(remoteId); }
}

// ---- Google Drive (real adapter; untested against live Google in Phase D) ----
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export interface DriveTokens { access_token: string; refresh_token?: string; expires_at: number; email?: string }
export function driveAuthUrl(clientId: string, redirectUri: string, state?: string): string {
  const q = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
    scope: DRIVE_SCOPE, access_type: 'offline', prompt: 'consent',
  });
  if (state) q.set('state', state);
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}
async function tokenRequest(body: Record<string, string>): Promise<any> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`google token error: ${j.error_description || j.error || r.status}`);
  return j;
}
export async function exchangeDriveCode(clientId: string, clientSecret: string, code: string, redirectUri: string): Promise<DriveTokens> {
  const j = await tokenRequest({ client_id: clientId, client_secret: clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri });
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000 };
}
export async function refreshDriveToken(clientId: string, clientSecret: string, refreshToken: string): Promise<DriveTokens> {
  const j = await tokenRequest({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' });
  return { access_token: j.access_token, refresh_token: refreshToken, expires_at: Date.now() + (j.expires_in || 3600) * 1000 };
}

export class GoogleDriveProvider implements StorageProvider {
  name = 'google-drive';
  private folderId: string | null = null;
  constructor(
    private clientId: string,
    private clientSecret: string,
    private getTokens: () => DriveTokens | null,
    private saveTokens: (t: DriveTokens) => void,
  ) {}
  private async accessToken(): Promise<string> {
    const t = this.getTokens();
    if (!t) throw new Error('google drive not connected');
    if (Date.now() < t.expires_at - 60_000) return t.access_token;
    if (!t.refresh_token) throw new Error('google drive token expired and no refresh token');
    const fresh = await refreshDriveToken(this.clientId, this.clientSecret, t.refresh_token);
    this.saveTokens(fresh);
    return fresh.access_token;
  }
  private async api(path: string, init: RequestInit = {}): Promise<any> {
    const token = await this.accessToken();
    const r = await fetch(`https://www.googleapis.com${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.headers as any || {}) },
    });
    if (r.status === 401) throw new Error('google drive authorization expired');
    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      throw new Error(`google drive api error ${r.status}: ${txt.slice(0, 200)}`);
    }
    return r;
  }
  private async ensureFolder(): Promise<string> {
    if (this.folderId) return this.folderId;
    const q = encodeURIComponent("name = 'HomeNotes AI Backups' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
    const r = await this.api(`/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`);
    const j = await r.json();
    if (j.files?.length) { this.folderId = j.files[0].id as string; return this.folderId; }
    const c = await this.api('/drive/v3/files', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'HomeNotes AI Backups', mimeType: 'application/vnd.google-apps.folder' }),
    });
    const created = await c.json();
    this.folderId = created.id as string;
    return this.folderId;
  }
  async upload(fileName: string, data: Buffer): Promise<string> {
    const folder = await this.ensureFolder();
    const boundary = 'hnbak-' + Math.random().toString(36).slice(2);
    const meta = Buffer.from(JSON.stringify({ name: fileName, parents: [folder] }), 'utf8');
    const head = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, 'utf8');
    const mid = Buffer.from(
      `\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`, 'utf8');
    const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([head, meta, mid, data, tail]);
    const r = await this.api('/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}`, 'Content-Length': String(body.length) },
      body,
    });
    const j = await r.json();
    if (!j.id) throw new Error('google drive upload failed: no file id returned');
    return j.id as string;
  }
  async verifyUpload(remoteId: string, data: Buffer): Promise<boolean> {
    // Compare the encrypted .hnbak bytes, not the plaintext manifest hash.
    // If Drive cannot supply a checksum yet, fail closed and keep old copies.
    const r = await this.api(`/drive/v3/files/${encodeURIComponent(remoteId)}?fields=id,size,sha256Checksum,trashed`);
    const file = await r.json();
    return file.id === remoteId && file.trashed === false && Number(file.size) === data.length
      && file.sha256Checksum === sha256Hex(data);
  }
  async download(remoteId: string): Promise<Buffer> {
    const r = await this.api(`/drive/v3/files/${encodeURIComponent(remoteId)}?alt=media`);
    return Buffer.from(await r.arrayBuffer());
  }
  async list(): Promise<DriveFileInfo[]> {
    const folder = await this.ensureFolder();
    const q = encodeURIComponent(`'${folder}' in parents and trashed = false`);
    const r = await this.api(`/drive/v3/files?q=${q}&fields=files(id,name,size,createdTime)&orderBy=createdTime desc&pageSize=100`);
    const j = await r.json();
    return (j.files || []).map((f: any) => ({ id: f.id, name: f.name, size: Number(f.size || 0), createdAt: f.createdTime }));
  }
  async remove(remoteId: string): Promise<void> {
    await this.api(`/drive/v3/files/${encodeURIComponent(remoteId)}`, { method: 'DELETE' });
  }
}
