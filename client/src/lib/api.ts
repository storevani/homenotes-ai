import type { Note } from './types';

let csrf = '';
export class ApiError extends Error {
  constructor(message: string, public status: number, public data: any) { super(message); }
}
export function setCsrf(t: string) { csrf = t; }
export function getCsrf(): string { return csrf; }
async function request(path: string, opts: RequestInit = {}) {
  const headers: Record<string, string> = { ...(opts.headers as any || {}) };
  if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (csrf && opts.method && opts.method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const r = await fetch(path, { ...opts, headers, credentials: 'include' });
  const text = await r.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new ApiError((data && data.error) || `HTTP ${r.status}`, r.status, data);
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
export const apiDel = (p: string) => api(p, { method: 'DELETE' });
