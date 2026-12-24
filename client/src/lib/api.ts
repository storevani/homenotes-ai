import type { Note } from './types';
type NoteReceipt = (note: Note, created: boolean) => Promise<void>;
let acknowledge: NoteReceipt | undefined;
let csrf = '';
let expectedScope = '';
export function setExpectedScope(scope?: string, receipt?: NoteReceipt) {
  expectedScope = scope || '';
  acknowledge = scope ? receipt : undefined;
}
export class ApiError extends Error {
  constructor(message: string, public status: number, public data: any) { super(message); }
}
export function setCsrf(t: string) { csrf = t; }
export function getCsrf(): string { return csrf; }
async function request(path: string, opts: RequestInit = {}) {
  const scope = expectedScope;
  const receipt = acknowledge;
  const headers: Record<string, string> = { ...(opts.headers as any || {}) };
  if (['/api/me', '/api/login', '/api/login/2fa', '/api/2fa/setup/verify'].includes(path)) {
    headers['X-HomeNotes-Sync'] = '1';
  }
  if (expectedScope && (path.startsWith('/api/notes') || path.startsWith('/api/sync/') || path.startsWith('/api/import'))) {
    headers['X-HomeNotes-Sync-Scope'] = expectedScope;
  }
  if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (csrf && opts.method && opts.method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const r = await fetch(path, { ...opts, headers, credentials: 'include' });
  const text = await r.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new ApiError((data && data.error) || `HTTP ${r.status}`, r.status, data);
  // Save the acknowledged response before callers refresh lists or clear
  // drafts. A successful create is never retried due to local storage errors.
  if (receipt && scope === expectedScope) {
    const created = opts.method === 'POST' && ['/api/notes', '/api/notes/from-template', '/api/import', '/api/import/folder'].includes(path);
    const updated = opts.method === 'PUT' && /^\/api\/notes\/\d+$/.test(path);
    const note = path === '/api/import/folder' ? data?.firstNote : data;
    if (note && (created || updated)) await receipt(note, created);
  }
  return { data, headers: r.headers };
}
export async function api(path: string, opts: RequestInit = {}) {
  return (await request(path, opts)).data;
}
export async function getNotesPage(params: URLSearchParams) {
  const { data, headers } = await request('/api/notes?' + params.toString());
  return { notes: data as Note[], nextCursor: headers.get('X-Next-Cursor') };
}
export const apiGet = (p: string) => api(p);
export const apiPost = (p: string, body?: any) => api(p, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
export const apiPut = (p: string, body: any) => api(p, { method: 'PUT', body: JSON.stringify(body) });
export const apiDel = (p: string, body?: any) => api(p, { method: 'DELETE', body: body ? JSON.stringify(body) : undefined });
