let csrf = '';
let expectedScope = '';
export function setExpectedScope(scope?: string) { expectedScope = scope || ''; }
export class ApiError extends Error {
  constructor(message: string, public status: number, public data: any) { super(message); }
}
export function setCsrf(t: string) { csrf = t; }
export function getCsrf(): string { return csrf; }
export async function api(path: string, opts: RequestInit = {}) {
  const headers: Record<string, string> = { ...(opts.headers as any || {}) };
  if (['/api/me', '/api/login', '/api/login/2fa', '/api/2fa/setup/verify'].includes(path)) {
    headers['X-HomeNotes-Sync'] = '1';
  }
  if (expectedScope && (path.startsWith('/api/notes') || path.startsWith('/api/sync/'))) {
    headers['X-HomeNotes-Sync-Scope'] = expectedScope;
  }
  if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (csrf && opts.method && opts.method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const r = await fetch(path, { ...opts, headers, credentials: 'include' });
  const text = await r.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new ApiError((data && data.error) || `HTTP ${r.status}`, r.status, data);
  return data;
}
export const apiGet = (p: string) => api(p);
export const apiPost = (p: string, body?: any) => api(p, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
export const apiPut = (p: string, body: any) => api(p, { method: 'PUT', body: JSON.stringify(body) });
export const apiDel = (p: string) => api(p, { method: 'DELETE' });
