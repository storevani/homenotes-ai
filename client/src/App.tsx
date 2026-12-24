import { submitQuickCaptureSafely } from './lib/uxSafety';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, apiGet, apiPost, apiPut, apiDel, getNotesPage, setCsrf, setExpectedScope } from './lib/api';
import type { Note, Notebook, TagCount, ViewMode, SaveState, TreeNote, Template, Ancestor, TaskItem, NoteVersion } from './lib/types';
import { sortNotes } from './lib/types';
import {
  cacheLocalDraft, cacheOfflineData, cacheOfflineNote, cacheOfflineUser, clearOfflineUser, clearSyncedOfflineCache, countLocalDraftBackups, canReadOfflineDraftQueue,
  getLocalDraft, getOfflineData, getOfflineDrafts, bindOfflineUser, getOfflineUser, persistOfflineDraft, hasDivergentLocalBackup, canFinalizeOfflineDraft,
  removeLocalDraftIfMatching, removeOfflineDraftIfUnchanged, sameDraftContent, type OfflineDraft, type LocalDraftBackup,
} from './lib/offline';
import Sidebar from './components/Sidebar';
import DeviceCopyPanel from './components/DeviceCopyPanel';
import { clearDeviceCopy, copyInfo, deviceError, deviceNote, recordAcknowledgement, exportCopy, readCopy, recoveryOwner,
  sameOwner, serverUnavailable, type DeviceOwner } from './lib/deviceCopy';
import MenuPopover from './components/MenuPopover';
import { recoveryMatches, canRestoreRecovery } from './lib/recovery';
import { RequestGate } from './lib/requestGate';
import { sameNoteScope, type NoteScope } from './lib/noteScope';
import { toggleTaskAtLine } from './lib/taskSource';
import { isDialogActive } from './lib/dialogFocus';
import NoteList from './components/NoteList';
import EditorPane from './components/EditorPane';
import LoginView from './components/LoginView';
import ThemePicker from './components/ThemePicker';
import { isThemeId, type ThemeId } from './lib/themes';
import { ConfirmDialog, Toast, Modal, inputCls } from './components/ui';
import OfflineInbox from './components/OfflineInbox';
import { pending as pendingCreations } from './lib/deviceVault';
import { Menu, Plus, Search, Palette, PanelLeft, LogOut, MoreHorizontal, Loader2 } from 'lucide-react';

import CommandPalette from './components/CommandPalette';
const SecurityPanel = lazy(() => import('./components/SecurityPanel'));
const BackupPanel = lazy(() => import('./components/BackupPanel'));
const JoplinPanel = lazy(() => import('./components/JoplinPanel'));
const AIPanel = lazy(() => import('./components/AIPanel'));
const TemplatesModal = lazy(() => import('./components/TemplatesModal'));
const TaskCenter = lazy(() => import('./components/TaskCenter'));
const QuickCapture = lazy(() => import('./components/QuickCapture'));

type Filter = '' | 'recent' | 'favorites' | 'pinned' | 'trash';
type ConfirmKind = { type: 'delete-note'; noteId: number } | { type: 'delete-notebook'; nb: Notebook } | { type: 'disable-2fa' } | { type: 'logout-all' } | null;
type SearchTarget = { noteId: number; query: string; nonce: number };
type NotebookFilter = number | 'unfiled' | null;
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
type SyncConflict = { draft: OfflineDraft; current: Note };

function useTheme() {
  const [theme, setTheme] = useState<ThemeId>(() => { try { const saved = localStorage.getItem('hn-theme'); return isThemeId(saved) ? saved : 'system'; } catch { return 'system'; } });
  const [dark, setDark] = useState(false);
  useEffect(() => {
    try { localStorage.setItem('hn-theme', theme); } catch {}
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const d = theme === 'dark' || (theme === 'system' && mq.matches);
      setDark(d);
      document.documentElement.classList.toggle('dark', d);
      for (const name of ['ocean', 'sunset', 'adventure', 'anime-girl']) {
        document.documentElement.classList.toggle(`theme-${name}`, theme === name);
      }
    };
    apply(); mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  return { theme, setTheme, dark };
}

// Thin drag handle between two resizable panels.
function ResizeHandle({ onResize }: { onResize: (dx: number) => void }) {
  const lastX = useRef(0);
  return (
    <div role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Kéo để đổi chiều rộng"
      className="w-1 shrink-0 cursor-col-resize hover:bg-accent/60 focus-visible:bg-accent active:bg-accent transition-colors touch-none"
      onPointerDown={e => {
        if (e.button !== 0) return;
        e.preventDefault();
        lastX.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        onResize(e.clientX - lastX.current);
        lastX.current = e.clientX;
      }}
      onKeyDown={e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault(); onResize(e.key === 'ArrowLeft' ? -16 : 16);
      }}
    />
  );
}

// Children wrapped in memo() must not re-render on every key press only because
// their callbacks are new closures. The returned functions keep one identity
// and always call the newest version.
function useStableHandlers<T extends Record<string, (...args: any[]) => any>>(handlers: T): T {
  const latest = useRef(handlers);
  useLayoutEffect(() => { latest.current = handlers; });
  const [stable] = useState(() => Object.fromEntries(Object.keys(handlers).map(name =>
    [name, (...args: any[]) => latest.current[name](...args)])) as T);
  return stable;
}

function noteListParams(tag: string, notebook: NotebookFilter, filter: Filter): URLSearchParams {
  const params = new URLSearchParams();
  if (tag) params.set('tag', tag);
  if (notebook === 'unfiled') params.set('unfiled', '1');
  else if (notebook !== null) params.set('notebook_id', String(notebook));
  if (filter && filter !== 'recent') params.set('filter', filter);
  return params;
}
const noteListCacheKey = (params: URLSearchParams) => 'notes-' + (params.toString() || 'all');

export default function App() {
  const { theme, setTheme, dark } = useTheme();
  const [user, setUser] = useState<any>(null);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [oldOwner, setOldOwner] = useState<DeviceOwner | null>(null);
  const activeUser = useRef<DeviceOwner | null>(null);
  function bindDeviceSession(account: DeviceOwner) {
    activeUser.current = account;
    setExpectedScope(account.syncScope, async (note, created) => {
      if (!sameOwner(account, activeUser.current)) return;
      try { await recordAcknowledgement(account, note, created); }
      catch (error) {
        if (sameOwner(account, activeUser.current)) {
          toastMsg('Máy chủ đã lưu nhưng bản sao trên thiết bị chưa cập nhật. ' + deviceError(error), 'err');
        }
      }
    });
  }
  function startSession(account: DeviceOwner, csrf: string) {
    bindDeviceSession(account);
    setOldOwner(null);
    setUser(account); setCsrf(csrf); cacheOfflineUser(account);
  }
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authErr, setAuthErr] = useState('');
  const [setupForm, setSetupForm] = useState({ username: '', password: '' });
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [selected, setSelected] = useState<Note | null>(null);
  const [draft, setDraft] = useState({ title: '', content: '', tags: '' });
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>('split');
  const [filter, setFilter] = useState<Filter>('');
  const [notebookFilter, setNotebookFilter] = useState<NotebookFilter>(null);
  const [tagFilter, setTagFilter] = useState('');
  const [sort, setSort] = useState<'updated' | 'created' | 'title'>('updated');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [appMenuOpen, setAppMenuOpen] = useState(false);
  const appMenuAnchor = useRef<HTMLButtonElement>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [searchTarget, setSearchTarget] = useState<SearchTarget | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err' }>({ msg: '', kind: 'ok' });
  const [notesLoading, setNotesLoading] = useState(true);
  const nextCursor = useRef<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const listLoads = useRef(0);
  const notesRef = useRef(notes); notesRef.current = notes;
  const setCursor = (cursor: string | null) => { nextCursor.current = cursor; setHasMore(!!cursor); };
  const [notesError, setNotesError] = useState('');
  const [notesCached, setNotesCached] = useState(false);
  const [openingNote, setOpeningNote] = useState<number | null>(null);
  const [visibleOpeningNote, setVisibleOpeningNote] = useState<number | null>(null);
  useEffect(() => {
    if (openingNote === null) {
      setVisibleOpeningNote(null);
      return;
    }
    const timer = window.setTimeout(() => setVisibleOpeningNote(openingNote), 300);
    return () => window.clearTimeout(timer);
  }, [openingNote]);
  const [openError, setOpenError] = useState<{ id: number; query: string; message: string } | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState('');
  const listGate = useRef(new RequestGate());
  const openGate = useRef(new RequestGate());
  const metaGate = useRef(new RequestGate());
  const openingRef = useRef(false);
  const cachedSelectionRef = useRef<number | null>(null);
  const loadedListKey = useRef('');
  const listKey = JSON.stringify([tagFilter, notebookFilter, filter, sort, user?.id]);
  const listKeyRef = useRef(listKey); listKeyRef.current = listKey;
  const [versions, setVersions] = useState<NoteVersion[]>([]);
  const [backlinks, setBacklinks] = useState<any[]>([]);
  const [attachments, setAttachments] = useState<any[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [newNotebook, setNewNotebook] = useState('');
  const [loginStep, setLoginStep] = useState<'password' | '2fa' | 'setup2fa'>('password');
  const [loginChallenge, setLoginChallenge] = useState('');
  const [loginCode, setLoginCode] = useState('');
  const [securityOpen, setSecurityOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [joplinOpen, setJoplinOpen] = useState(false);
  const [secStatus, setSecStatus] = useState<any>(null);
  const [secSessions, setSecSessions] = useState<any[]>([]);
  const [setupData, setSetupData] = useState<any>(null);
  const [setupCode, setSetupCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [secErr, setSecErr] = useState('');
  const [secMsg, setSecMsg] = useState('');
  const [disableForm, setDisableForm] = useState({ password: '', code: '' });
  const [regenForm, setRegenForm] = useState({ password: '', code: '' });
  const [pwForm, setPwForm] = useState({ current: '', next: '', code: '' });
  const [confirm, setConfirm] = useState<ConfirmKind>(null);
  const [renameNb, setRenameNb] = useState<{ nb: Notebook; title: string } | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [recovery, setRecoveryState] = useState<{ noteId: number; backup: LocalDraftBackup } | null>(null);
  const recoveryRef = useRef<typeof recovery>(null);
  const setRecovery = useCallback((value: typeof recovery) => {
    recoveryRef.current = value; setRecoveryState(value);
  }, []);
  const localDraft = selected && recovery?.noteId === selected.id ? recovery.backup : null;
  const recoveryCopyBusy = useRef(false);
  const [syncConflict, setSyncConflict] = useState<SyncConflict | null>(null);
  const [conflictDeferred, setConflictDeferred] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => { try { return Number(localStorage.getItem('hn-sidebar-w') || 252); } catch { return 252; } });
  const [noteListWidth, setNoteListWidth] = useState(() => { try { return Number(localStorage.getItem('hn-notelist-w') || 320); } catch { return 320; } });
  const [noteListCollapsed, setNoteListCollapsed] = useState(false);
  const [listRequested, setListRequested] = useState(false);
  const [wideWorkspace, setWideWorkspace] = useState(() => matchMedia('(min-width: 80rem)').matches);
  useEffect(() => {
    const media = matchMedia('(min-width: 80rem)');
    const update = () => { setWideWorkspace(media.matches); if (media.matches) setSidebarOpen(false); };
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  const [aiOpen, setAiOpen] = useState(false);
  // AppFlowy workspace: nested-page tree + templates.
  const [treeNotes, setTreeNotes] = useState<TreeNote[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<TreeNote | null>(null);
  const [folderImportBusy, setFolderImportBusy] = useState(false);
  const [syncPending, setSyncPending] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [taskCenterOpen, setTaskCenterOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const saveTimer = useRef<any>(null);
  const toastTimer = useRef<any>(null);
  const saveSeq = useRef(0);
  const editVersionRef = useRef(0);
  const dirtyRef = useRef(false);
  const sessionEpochRef = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const noteRevisions = useRef(new Map<number, number>());
  const selectedIdRef = useRef<number | null>(null);
  const selectionGeneration = useRef(0);
  const scope = (): NoteScope => ({ noteId: selectedIdRef.current, epoch: sessionEpochRef.current, selection: selectionGeneration.current });
  const scopeCurrent = (start: NoteScope) => sameNoteScope(start, scope());
  const navigationSnapshot = () => ({ scope: scope(), edit: editVersionRef.current, request: openGate.current.snapshot() });
  const navigationCurrent = (start: ReturnType<typeof navigationSnapshot>) =>
    scopeCurrent(start.scope) && editVersionRef.current === start.edit && openGate.current.isCurrent(start.request);
  function showNoteList() {
    openGate.current.invalidate(); openingRef.current = false; setOpeningNote(null); setOpenError(null);
    setListRequested(true); setSidebarOpen(false); setNoteListCollapsed(false);
    if (!matchMedia('(min-width: 64rem)').matches) {
      requestAnimationFrame(() => document.getElementById('hn-note-list-heading')?.focus({ preventScroll: true }));
    }
  }
  function showNote(note: Note) {
    setSelected(note); setListRequested(false); setSidebarOpen(false);
    focusCompactEditor();
  }
  function focusCompactEditor() {
    if (!matchMedia('(min-width: 64rem)').matches) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.hn-editor-pane')?.focus({ preventScroll: true }));
    }
  }
  const draftBackupTimer = useRef<any>(null);
  const syncRunning = useRef(false);
  const syncConflictBlocked = useRef(false);
  const userId = Number(user?.id || 0);
  const openCapture = useCallback(() => {
    if (!online && user?.offlineCreate) setInboxOpen(true);
    else setQuickCaptureOpen(true);
  }, [online, user?.offlineCreate]);
  useEffect(() => {
    if (!userId) return;
    const url = new URL(window.location.href);
    const action = url.searchParams.get('action');
    if (action === 'capture') openCapture();
    else if (action === 'search') setPaletteOpen(true);
    else return;
    url.searchParams.delete('action');
    window.history.replaceState(window.history.state, '', url);
  }, [userId, openCapture]);
  const workspaceRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const workspace = workspaceRef.current, viewport = window.visualViewport;
    if (!workspace || !viewport || !matchMedia('(pointer: coarse)').matches) return;
    const update = () => {
      const typing = document.activeElement?.matches('input, textarea, [contenteditable="true"]');
      const keyboard = !!typing && viewport.scale === 1 && window.innerHeight - viewport.height > 100;
      workspace.classList.toggle('hn-keyboard', keyboard);
      if (keyboard) workspace.style.setProperty('--hn-workspace-height', `${Math.floor(viewport.height)}px`);
      else workspace.style.removeProperty('--hn-workspace-height');
    };
    viewport.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    update();
    return () => { viewport.removeEventListener('resize', update); document.removeEventListener('focusin', update); };
  }, [userId]);
  const markDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    if (value) { editVersionRef.current++; setSaveState('idle'); }
    setDirty(value);
  }, []);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  const clearToast = useCallback(() => {
    clearTimeout(toastTimer.current);
    setToast({ msg: '', kind: 'ok' });
  }, []);
  const toastMsg = useCallback((m: string, kind: 'ok' | 'err' = 'ok') => {
    clearTimeout(toastTimer.current);
    setToast({ msg: m, kind });
    toastTimer.current = setTimeout(() => setToast({ msg: '', kind: 'ok' }), 3500);
  }, []);
  // A toast belongs to the auth step that produced it: never let the
  // "admin account created" toast linger onto the 2FA screen.
  useEffect(() => { clearToast(); }, [loginStep, clearToast]);

  // Browser network state is advisory; failed writes still enter the queue.
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  useEffect(() => {
    const capture = (event: Event) => { event.preventDefault(); setInstallPrompt(event as InstallPromptEvent); };
    const installed = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', installed);
    return () => { window.removeEventListener('beforeinstallprompt', capture); window.removeEventListener('appinstalled', installed); };
  }, []);

  const loadAll = useCallback(async () => {
    const sessionEpoch = sessionEpochRef.current;
    try {
      const [nb, tg] = await Promise.all([apiGet('/api/notebooks'), apiGet('/api/tags')]);
      if (sessionEpoch !== sessionEpochRef.current) return;
      setNotebooks(nb); setTags(tg);
      if (userId) { cacheOfflineData(userId, 'notebooks', nb); cacheOfflineData(userId, 'tags', tg); }
    } catch (e: any) {
      if (sessionEpoch !== sessionEpochRef.current) return;
      const nb = userId ? getOfflineData<Notebook[]>(userId, 'notebooks') : null;
      const tg = userId ? getOfflineData<TagCount[]>(userId, 'tags') : null;
      if (nb && tg) { setNotebooks(nb); setTags(tg); }
      else toastMsg('Không tải được notebooks/tags: ' + e.message, 'err');
    }
  }, [toastMsg, userId]);

  // Sidebar page tree (nested pages): lightweight, no content.
  const loadTree = useCallback(async () => {
    const sessionEpoch = sessionEpochRef.current;
    try { const data = await apiGet('/api/notes/tree'); if (sessionEpoch !== sessionEpochRef.current) return; setTreeNotes(data); if (userId) cacheOfflineData(userId, 'tree', data); }
    catch (e: any) { if (sessionEpoch !== sessionEpochRef.current) return; const data = userId ? getOfflineData<TreeNote[]>(userId, 'tree') : null; if (data) setTreeNotes(data); else toastMsg('Không tải được cây trang: ' + e.message, 'err'); }
  }, [toastMsg, userId]);
  const loadTemplates = useCallback(async () => {
    const sessionEpoch = sessionEpochRef.current;
    try { const data = await apiGet('/api/templates'); if (sessionEpoch !== sessionEpochRef.current) return; setTemplates(data); if (userId) cacheOfflineData(userId, 'templates', data); }
    catch (e: any) { if (sessionEpoch !== sessionEpochRef.current) return; const data = userId ? getOfflineData<Template[]>(userId, 'templates') : null; if (data) setTemplates(data); else toastMsg('Không tải được mẫu: ' + e.message, 'err'); }
  }, [toastMsg, userId]);

  // Ancestor chain of the selected note, computed from the tree (root first,
  // including the note itself). Used for the editor breadcrumb.
  const ancestors: Ancestor[] = useMemo(() => {
    if (!selected) return [];
    const byId = new Map(treeNotes.map(t => [t.id, t]));
    const chain: Ancestor[] = [];
    let cur: TreeNote | undefined = byId.get(selected.id);
    const seen = new Set<number>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift({ id: cur.id, title: cur.title, icon: cur.icon });
      cur = cur.parent_note_id !== null ? byId.get(cur.parent_note_id) : undefined;
    }
    if (chain.length === 0) chain.push({ id: selected.id, title: selected.title, icon: selected.icon ?? null });
    return chain;
  }, [selected, treeNotes]);

  const loadNotes = useCallback(async () => {
    // A response for an earlier filter/account cannot update the visible list.
    if (listKeyRef.current !== listKey) return;
    const request = listGate.current.begin();
    const epoch = sessionEpochRef.current;
    const current = () => listGate.current.isCurrent(request) && listKeyRef.current === listKey && epoch === sessionEpochRef.current;
    const params = noteListParams(tagFilter, notebookFilter, filter);
    const cacheKey = noteListCacheKey(params);
    const order = filter === 'recent' ? 'updated' : sort;
    // A refresh keeps as many notes on screen as the user already scrolled to.
    const shown = loadedListKey.current === listKey ? notesRef.current.length : 0;
    listLoads.current++;
    if (loadedListKey.current !== listKey) { setNotesLoading(true); setNotes([]); }
    setNotesError(''); setNotesCached(false);
    const tryAutoOpen = async (sorted: Note[], cached: boolean) => {
      if (!current() || openingRef.current || selectedIdRef.current || window.innerWidth < 1280 || !sorted.length) return;
      const selection = openGate.current.snapshot();
      let savedId = 0;
      try { savedId = Number(localStorage.getItem('hn-selected-id')); } catch {}
      const id = sorted.some(n => n.id === savedId) ? savedId : sorted[0].id;
      try {
        const note = cached ? await deviceNote(user, id) : await apiGet('/api/notes/' + id);
        if (!current() || !openGate.current.isCurrent(selection) || openingRef.current || selectedIdRef.current || !note) return;
        if (!cached && userId) cacheOfflineNote(userId, note);
        cachedSelectionRef.current = cached ? note.id : null;
        setSelected(note);
      } catch {
        if (current() && openGate.current.isCurrent(selection) && !openingRef.current && !selectedIdRef.current) {
          setOpenError({ id, query: '', message: 'Không mở được ghi chú. Hãy thử lại.' });
        }
      }
    };
    try {
      const first = await getNotesPage(params);
      if (!current()) return;
      const found = new Map(first.notes.map(note => [note.id, note]));
      let cursor = first.nextCursor;
      // The server pages by last edit. Other orders are only right once every
      // note is here (Vietnamese title order is not available in SQLite).
      while (cursor && (order !== 'updated' || found.size < shown)) {
        params.set('cursor', cursor);
        const page = await getNotesPage(params);
        if (!current()) return;
        for (const note of page.notes) if (!found.has(note.id)) found.set(note.id, note);
        cursor = page.nextCursor;
      }
      const sorted = sortNotes([...found.values()], order);
      loadedListKey.current = listKey;
      setNotes(sorted); setCursor(cursor);
      if (userId) cacheOfflineData(userId, cacheKey, sortNotes(first.notes, order));
      void tryAutoOpen(sorted, false);
    } catch (error: any) {
      if (!current()) return;
      let cached = userId ? getOfflineData<Note[]>(userId, cacheKey) : null;
      if (user?.syncScope && serverUnavailable(error)) {
        const archive = await readCopy(user).catch(() => null);
        if (!current()) return;
        if (archive) {
          const drafts = new Map(getOfflineDrafts(userId).map(d => [d.noteId, d]));
          cached = archive.notes.filter(n =>
            (!!n.deleted_at === (filter === 'trash')) &&
            (notebookFilter === null || n.notebook_id === (notebookFilter === 'unfiled' ? null : notebookFilter)) &&
            (!tagFilter || n.tags.includes(tagFilter)) &&
            (filter !== 'favorites' || n.is_favorite) && (filter !== 'pinned' || n.is_pinned)
          ).map(n => {
            const queued = drafts.get(n.id);
            return queued ? { ...n, title: queued.title, content: queued.content } : n;
          });
        }
      }
      if (cached) {
        const sorted = sortNotes(cached, order);
        loadedListKey.current = listKey;
        setNotes(sorted); setCursor(null); setNotesCached(true);
        void tryAutoOpen(sorted, true);
      } else setNotesError('Không tải được ghi chú: ' + (error?.message || 'Lỗi kết nối'));
    } finally { listLoads.current--; if (current()) setNotesLoading(false); }
  }, [tagFilter, notebookFilter, filter, sort, userId, listKey, user]);

  const loadMoreNotes = useCallback(async () => {
    const cursor = nextCursor.current;
    if (!cursor || loadingMoreRef.current || listLoads.current || loadedListKey.current !== listKey) return;
    const request = listGate.current.snapshot(), epoch = sessionEpochRef.current;
    // Any refresh or filter change replaces the list and its cursor.
    const current = () => listGate.current.isCurrent(request) && listKeyRef.current === listKey && epoch === sessionEpochRef.current;
    const params = noteListParams(tagFilter, notebookFilter, filter);
    params.set('cursor', cursor);
    loadingMoreRef.current = true; setLoadingMore(true);
    try {
      const page = await getNotesPage(params);
      if (!current()) return;
      // An edit between requests may move a note across the page boundary.
      setNotes(previous => {
        const ids = new Set(previous.map(note => note.id));
        return sortNotes([...previous, ...page.notes.filter(note => !ids.has(note.id))], filter === 'recent' ? 'updated' : sort);
      });
      setCursor(page.nextCursor);
    } catch {
      if (current()) toastMsg('Không tải được thêm ghi chú. Hãy thử lại.', 'err');
    } finally { loadingMoreRef.current = false; setLoadingMore(false); }
  }, [tagFilter, notebookFilter, filter, sort, listKey, toastMsg]);

  // After a save the server returned the whole note: update its own row
  // instead of downloading the list, tree, notebooks and tags again.
  const showSavedNote = useCallback((note: Note, tagsChanged: boolean) => {
    if (tagsChanged) void loadAll();
    setTreeNotes(tree => tree.map(item => item.id === note.id
      ? { ...item, title: note.title, icon: note.icon, updated_at: note.updated_at } : item));
    if (listKeyRef.current !== listKey) return;
    // A list request already on its way may hold the old text, and a note
    // outside the loaded rows has no row to update. Reload in those cases.
    if (listLoads.current || loadingMoreRef.current || loadedListKey.current !== listKey ||
        !notesRef.current.some(item => item.id === note.id) || (tagFilter && !note.tags.includes(tagFilter))) {
      void loadNotes(); return;
    }
    const row = { ...note, content: note.content.slice(0, 1000) };
    const order = filter === 'recent' ? 'updated' : sort;
    const next = sortNotes(notesRef.current.map(item => item.id === note.id ? row : item), order);
    setNotes(next);
    if (userId) cacheOfflineData(userId, noteListCacheKey(noteListParams(tagFilter, notebookFilter, filter)), next.slice(0, 200));
  }, [tagFilter, notebookFilter, filter, sort, listKey, userId, loadNotes, loadAll]);

  useEffect(() => {
    const sessionEpoch = sessionEpochRef.current;
    (async () => {
      try {
        const me = await api('/api/me', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
        if (sessionEpoch !== sessionEpochRef.current || activeUser.current) return;
        startSession(me.user, me.csrfToken);
      } catch (error) {
        if (sessionEpoch !== sessionEpochRef.current || activeUser.current) return;
        const cached = getOfflineUser();
        const down = serverUnavailable(error);
        let setup = false;
        if (!down) {
          try { setup = (await apiGet('/api/setup-status')).needsSetup; } catch {}
        }
        if (sessionEpoch !== sessionEpochRef.current || activeUser.current) return;
        setNeedsSetup(setup);
        if (!cached || (!down && !setup)) return;
        const archive = await recoveryOwner(cached).catch(() => null);
        const hasCreations = down && cached.offlineCreate && cached.syncScope &&
          await pendingCreations(cached.syncScope).then(items => items.length > 0).catch(() => false);
        if (sessionEpoch !== sessionEpochRef.current || activeUser.current) return;
        if (archive && (setup || !sameOwner(cached, archive))) { setOldOwner(archive); return; }
        if (down && (!navigator.onLine || archive || hasCreations)) {
          bindOfflineUser(cached); bindDeviceSession(cached);
          setUser(cached); setSyncPending(getOfflineDrafts(Number(cached.id)).length);
        }
      }
    })();
  }, []);
  useEffect(() => { if (user) { loadAll(); loadTree(); loadTemplates(); } }, [user, loadAll, loadTree, loadTemplates]);
  useEffect(() => { if (userId) { const t = setTimeout(loadNotes, 250); return () => clearTimeout(t); } }, [userId, loadNotes]);
  // Saves no longer reload the lists, so pick up edits from other devices when
  // the user comes back to this tab.
  useEffect(() => {
    if (!userId) return;
    let hiddenAt = 0;
    const visible = () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (!hiddenAt || Date.now() - hiddenAt < 60000 || !navigator.onLine) return;
      hiddenAt = 0;
      void loadNotes(); void loadTree(); void loadAll();
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [userId, loadNotes, loadTree, loadAll]);
  useEffect(() => {
    if (!user?.joplinSync || !online) return;
    let active = true;
    let lastPull = '';
    const check = async () => {
      if (document.hidden || !active) return;
      try {
        const {account} = await apiGet('/api/joplin');
        if (!active || !account?.enabled || !account.last_pull || account.last_pull === lastPull) return;
        lastPull = account.last_pull;
        void loadNotes(); void loadTree(); void loadAll();
      } catch {}
    };
    const timer = window.setInterval(check, 30000);
    document.addEventListener('visibilitychange', check);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [user, online, loadNotes, loadTree, loadAll]);
  useEffect(() => { if (userId) setSyncPending(getOfflineDrafts(userId).length); }, [userId]);
  useLayoutEffect(() => {
    selectionGeneration.current++;
    metaGate.current.invalidate();
    setMetaLoading(false); setMetaError('');
    if (selected) {
      selectedIdRef.current = selected.id;
      setDraft({ title: selected.title, content: selected.content, tags: selected.tags.join(', ') });
      dirtyRef.current = false; setDirty(false); setLastSaved(null);
      const queued = !!userId && getOfflineDrafts(userId).some(item => item.noteId === selected.id);
      const serverConfirmed = online && cachedSelectionRef.current !== selected.id;
      setSaveState(queued ? 'local' : serverConfirmed ? 'saved' : 'idle');
      setVersions([]); setBacklinks([]); setAttachments([]); setShowVersions(false);
      loadMeta(selected.id);
      // Local draft backup (offline safety net): if a newer unsynced draft
      // exists for this note, offer to restore it — server stays the source
      // of truth, the backup is only offered, never applied silently.
      try {
        const b = userId ? getLocalDraft(userId, selected.id) : null;
        if (b) {
          // Timestamps cannot prove a different backup is disposable.
          // Even an older copy may contain unique unsynced edits.
          if (b && (b.content !== selected.content || b.title !== selected.title ||
              b.tags !== selected.tags.join(', '))) {
            setRecovery({ noteId: selected.id, backup: b });
          } else if (serverConfirmed && !queued && userId && removeLocalDraftIfMatching(userId, selected.id, b) !== 'removed') {
            setRecovery({ noteId: selected.id, backup: b });
          } else setRecovery(null);
        } else setRecovery(null);
      } catch { setRecovery(null); }
    } else { selectedIdRef.current = null; setRecovery(null); dirtyRef.current = false; setDirty(false); }
  }, [selected?.id, userId]); // eslint-disable-line
  useEffect(() => {
    selectedIdRef.current = selected?.id ?? null;
    if (selected) noteRevisions.current.set(selected.id, selected.revision || 1);
  }, [selected?.id, selected?.revision]);

  async function loadMeta(id: number) {
    if (selectedIdRef.current !== id) return;
    const request = metaGate.current.begin(), epoch = sessionEpochRef.current;
    const current = () => metaGate.current.isCurrent(request) && epoch === sessionEpochRef.current && selectedIdRef.current === id;
    setMetaLoading(true); setMetaError('');
    try {
      const [v, b, a] = await Promise.all([apiGet(`/api/notes/${id}/versions`), apiGet(`/api/notes/${id}/backlinks`), apiGet(`/api/notes/${id}/attachments`)]);
      if (!current()) return;
      setVersions(v); setBacklinks(b); setAttachments(a);
    } catch { if (current()) setMetaError('Không tải được lịch sử, liên kết hoặc tệp đính kèm.'); }
    finally { if (current()) setMetaLoading(false); }
  }
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const saveNote = useCallback(async (d = draft): Promise<boolean> => {
    if (!selected) return true;
    if (localDraft) {
      setSaveState('backup');
      toastMsg('Hãy so sánh hoặc xử lý bản nháp đang được bảo vệ trước khi lưu.', 'err');
      return false;
    }
    const noteId = selected.id;
    const start = scope();
    const seq = ++saveSeq.current;
    const version = editVersionRef.current;
    const epoch = sessionEpochRef.current;
    const current = () => scopeCurrent(start) && epoch === sessionEpochRef.current &&
      seq === saveSeq.current && selectedIdRef.current === noteId && editVersionRef.current === version &&
      recoveryRef.current?.noteId !== noteId;
    if (current()) setSaveState('saving');
    const run = async (): Promise<boolean> => {
      if (!current()) return false; // A newer edit superseded this queued save.
      const tagsArr = d.tags.split(',').map(s => s.trim()).filter(Boolean);
      const revision = noteRevisions.current.get(noteId) || selected.revision || 1;
      const payload = { noteId, title: d.title, content: d.content, tags: d.tags, baseRevision: revision };
      const prior = userId ? getOfflineDrafts(userId).find(x => x.noteId === noteId) : undefined;
      const offline = (): boolean => {
        const status = userId ? persistOfflineDraft(userId, payload) : 'failed';
        if (status === 'queued') {
          const cached: Note = { ...selected, title: d.title, content: d.content, tags: tagsArr, updated_at: new Date().toISOString() };
          cacheOfflineNote(userId, cached);
          setSyncPending(getOfflineDrafts(userId).length);
          if (current()) {
            setSelected(cached); setDirty(false); setSaveState('local');
            setLastSaved(new Date().toLocaleTimeString('vi-VN'));
          }
        } else if (current()) {
          setDirty(true); setLastSaved(null); setSaveState(status === 'backup' ? 'backup' : 'error');
          toastMsg(status === 'backup'
            ? 'Chỉ sao lưu được bản nháp trên thiết bị; chưa vào hàng đợi đồng bộ. Hãy thử lưu lại.'
            : 'Không lưu được bản nháp (có thể hết dung lượng). Giữ trang mở và sao chép nội dung.', 'err');
        }
        return status !== 'failed';
      };
      if (!navigator.onLine) return offline();
      // Keep a recovery copy before a network request may stall or fail.
      if (userId && current()) cacheLocalDraft(userId, noteId, { ...d, savedAt: Date.now() });
      try {
        const updated = await apiPut('/api/notes/' + noteId, {
          title: d.title, content: d.content, tags: tagsArr, expected_revision: revision,
        });
        if (epoch !== sessionEpochRef.current) return true; // Logout invalidated this response.
        noteRevisions.current.set(noteId, updated.revision || revision + 1);
        if (userId) {
          // A successful online save does not automatically supersede a
          // different queued draft (which may contain unique offline edits).
          if (prior && sameDraftContent(prior, d) &&
              removeOfflineDraftIfUnchanged(userId, prior) === 'failed') {
            toastMsg('Server đã lưu nhưng không cập nhật được hàng đợi offline.', 'err');
          }
          cacheOfflineNote(userId, updated);
          setSyncPending(getOfflineDrafts(userId).length);
        }
        if (!current()) return true;
        const queued = !!userId && getOfflineDrafts(userId).some(x => x.noteId === noteId);
        cachedSelectionRef.current = null;
        setSelected(updated); dirtyRef.current = false; setDirty(false); setSaveState(queued ? 'local' : 'saved');
        setLastSaved(new Date().toLocaleTimeString('vi-VN'));
        const latestBackup = userId ? getLocalDraft(userId, noteId) : null;
        const backupChanged = !!latestBackup &&
          (latestBackup.title !== d.title || latestBackup.content !== d.content || latestBackup.tags !== d.tags);
        const cleanup = userId && !queued && !backupChanged ? removeLocalDraftIfMatching(userId, noteId, d) : 'removed';
        if (backupChanged || cleanup !== 'removed') {
          const remaining = userId ? getLocalDraft(userId, noteId) : null;
          setSaveState('backup');
          setRecovery(remaining ? { noteId, backup: remaining } : null);
          toastMsg('Máy chủ đã lưu nhưng còn bản nháp dự phòng hoặc không thể kiểm tra việc xóa. Hãy kiểm tra lại.', 'err');
        } else setRecovery(null);
        showSavedNote(updated, updated.tags.join('\n') !== selected.tags.join('\n'));
        loadMeta(noteId);
        return true;
      } catch (e: any) {
        // A later edit owns persistence. Never queue this older snapshot.
        if (!current()) return false;
        if (!(e instanceof ApiError) || e.status === 0 || !navigator.onLine) return offline();
        const backup = !!userId && cacheLocalDraft(userId, noteId, { ...d, savedAt: Date.now() });
        setSaveState('error'); setDirty(true); setLastSaved(null);
        toastMsg(e.status === 409
          ? 'Xung đột phiên bản; bản nháp ' + (backup ? 'còn trên thiết bị.' : 'chưa được sao lưu. Giữ trang mở.')
          : 'Lưu lỗi: ' + e.message + (backup ? ' (có sao lưu trên thiết bị)' : ' (không sao lưu được)'), 'err');
        return backup;
      }
    };
    const promise = saveQueue.current.then(run, run);
    saveQueue.current = promise.then(() => undefined, () => undefined);
    return await promise;
  }, [selected, draft, localDraft, showSavedNote, toastMsg, userId]);

  const syncOfflineDrafts = useCallback(async () => {
    if (!userId || syncRunning.current || syncConflictBlocked.current || !navigator.onLine) return;
    const sessionEpoch = sessionEpochRef.current;
    if (!canReadOfflineDraftQueue(userId)) {
      toastMsg('Không đọc được hàng đợi offline. Hãy kiểm tra dữ liệu trên thiết bị trước khi đồng bộ.', 'err');
      return;
    }
    const pending = getOfflineDrafts(userId);
    setSyncPending(pending.length);
    if (pending.length === 0) { syncConflictBlocked.current = false; return; }
    syncRunning.current = true; setSyncing(true);
    let conflictCount = 0;
    try {
      const me = await apiGet('/api/me');
      if (sessionEpoch !== sessionEpochRef.current) return;
      if (!sameOwner(user, me.user)) throw new Error('Tài khoản đã đổi. Không đồng bộ hàng đợi của người dùng khác.');
      startSession(me.user, me.csrfToken);
      for (const item of pending) {
        if (sessionEpoch !== sessionEpochRef.current) return;
        const editVersion = editVersionRef.current;
        const latestBeforeSend = getOfflineDrafts(userId).find(d => d.noteId === item.noteId);
        if (!latestBeforeSend || JSON.stringify(latestBeforeSend) !== JSON.stringify(item)) continue;
        // A queued version cannot replace a still-unsaved edit in the
        // currently open editor, even when editing began before sync started.
        if (selectedIdRef.current === item.noteId && dirtyRef.current) continue;
        if (hasDivergentLocalBackup(item, getLocalDraft(userId, item.noteId))) {
          throw new Error('Bản sao dự phòng mới hơn hàng đợi. Hãy mở ghi chú, khôi phục bản nháp và lưu lại.');
        }
        const tags = item.tags.split(',').map(tag => tag.trim()).filter(Boolean);
        try {
          const updated = await apiPut(`/api/notes/${item.noteId}`, {
            title: item.title, content: item.content, tags, expected_revision: item.baseRevision,
          });
          if (sessionEpoch !== sessionEpochRef.current) return;
          if (hasDivergentLocalBackup(item, getLocalDraft(userId, item.noteId))) {
            throw new Error('Có bản sao dự phòng mới hơn trong lúc đồng bộ. Đã giữ lại nội dung.');
          }
          const removed = removeOfflineDraftIfUnchanged(userId, item);
          if (removed === 'failed') throw new Error('Không thể ghi trạng thái hàng đợi offline; bản nháp vẫn được giữ.');
          noteRevisions.current.set(item.noteId, updated.revision || item.baseRevision + 1);
          if (removed === 'changed') continue; // A newer draft arrived during the request.
          cacheOfflineNote(userId, updated);
          if (selectedIdRef.current === item.noteId && editVersionRef.current === editVersion && !dirtyRef.current) {
            setSelected(updated); setDraft({ title: updated.title, content: updated.content, tags: updated.tags.join(', ') });
                dirtyRef.current = false; setDirty(false); setSaveState('saved');
            const clearResult = removeLocalDraftIfMatching(userId, item.noteId, item);
            if (clearResult !== 'removed') {
              const backup = getLocalDraft(userId, item.noteId);
              setRecovery(backup ? { noteId: item.noteId, backup } : null); setSaveState('backup');
              toastMsg('Vẫn còn bản nháp dự phòng khác nội dung. Hãy kiểm tra trước khi xóa.', 'err');
            } else setRecovery(null);
          }
        } catch (error: any) {
          if (sessionEpoch !== sessionEpochRef.current) return;
          const current = error instanceof ApiError && error.status === 409 ? error.data?.current as Note | undefined : undefined;
          const sameTags = current && [...current.tags].sort().join('\n') === [...tags].sort().join('\n');
          if (current && current.title === item.title && current.content === item.content && sameTags) {
            if (hasDivergentLocalBackup(item, getLocalDraft(userId, item.noteId))) {
              throw new Error('Có bản sao dự phòng mới hơn; không xóa bản nháp.');
            }
            const removed = removeOfflineDraftIfUnchanged(userId, item);
            if (removed === 'failed') throw new Error('Không cập nhật được hàng đợi offline; bản nháp vẫn được giữ.');
            noteRevisions.current.set(item.noteId, current.revision || item.baseRevision + 1);
            if (removed === 'removed') {
              cacheOfflineNote(userId, current);
              if (selectedIdRef.current === item.noteId && editVersionRef.current === editVersion && !dirtyRef.current) {
                setSelected(current); setDraft({ title: current.title, content: current.content, tags: current.tags.join(', ') });
                dirtyRef.current = false; setDirty(false); setSaveState('saved');
                const clearResult = removeLocalDraftIfMatching(userId, item.noteId, item);
                if (clearResult !== 'removed') {
                  const backup = getLocalDraft(userId, item.noteId);
                  setRecovery(backup ? { noteId: item.noteId, backup } : null); setSaveState('backup');
                  toastMsg('Vẫn còn bản nháp dự phòng khác nội dung. Hãy kiểm tra trước khi xóa.', 'err');
                } else setRecovery(null);
              }
            }
            continue;
          }
          if (current) {
            const latest = getOfflineDrafts(userId).find(draft => draft.noteId === item.noteId);
            if (!latest || JSON.stringify(latest) !== JSON.stringify(item)) continue;
            conflictCount++;
            setSyncConflict({ draft: item, current });
            break;
          }
          throw error;
        }
      }
      if (sessionEpoch !== sessionEpochRef.current) return;
      setSyncPending(getOfflineDrafts(userId).length);
      await Promise.all([loadNotes(), loadAll(), loadTree()]);
      if (sessionEpoch !== sessionEpochRef.current) return;
      if (conflictCount > 0) {
        syncConflictBlocked.current = true;
        toastMsg(`${conflictCount} ghi chú xung đột. Bản offline vẫn được giữ; mở ghi chú để xử lý.`, 'err');
      }
      else if (getOfflineDrafts(userId).length === 0) toastMsg('Đã đồng bộ ghi chú offline');
    } catch (error: any) {
      if (sessionEpoch === sessionEpochRef.current) {
        setSyncPending(getOfflineDrafts(userId).length);
        toastMsg('Chưa đồng bộ được: ' + error.message, 'err');
      }
    } finally {
      syncRunning.current = false; setSyncing(false);
    }
  }, [userId, loadNotes, loadAll, loadTree, toastMsg]);

  useEffect(() => {
    if (!online || !userId) return;
    void (async () => {
      if (dirty && selected) await saveNote();
      await syncOfflineDrafts();
    })();
  }, [online, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!userId || syncPending === 0) return;
    const timer = window.setInterval(() => { if (navigator.onLine) void syncOfflineDrafts(); }, 15000);
    return () => window.clearInterval(timer);
  }, [userId, syncPending, syncOfflineDrafts]);

  // Local draft backup: debounce 500ms after each edit; cleared on success.
  useEffect(() => {
    if (!dirty || !selected || localDraft) return;
    clearTimeout(draftBackupTimer.current);
    draftBackupTimer.current = setTimeout(() => {
      if (recoveryRef.current?.noteId === selected.id || selectedIdRef.current !== selected.id) return;
      try {
        if (userId && !cacheLocalDraft(userId, selected.id, { ...draft, savedAt: Date.now() })) {
          setSaveState('error'); setLastSaved(null);
        }
      } catch {}
    }, 500);
    return () => clearTimeout(draftBackupTimer.current);
  }, [draft, dirty, selected?.id, localDraft]); // eslint-disable-line

  useEffect(() => {
    if (!dirty || !selected || localDraft) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveNote(), 1200);
    return () => clearTimeout(saveTimer.current);
  }, [draft, dirty, localDraft]); // eslint-disable-line

  // Flush the pending auto-save before leaving the current note (v0.8.1).
  // Switching notes cancels the 1200ms auto-save timer (the effect cleanup
  // above), and the 500ms localStorage backup may not have fired yet — so
  // edits typed right before a switch were silently lost. The localStorage
  // write is synchronous and happens FIRST, so even if the network save
  // fails (offline), the restore banner can offer the draft back on
  // re-open. Call this in every path that changes `selected`.
  const flushPendingSave = useCallback(async (): Promise<boolean> => {
    if (!selected || !dirty) return true;
    if (localDraft || recoveryRef.current?.noteId === selected.id) {
      toastMsg('Còn nội dung đang sửa và bản nháp khác. Hãy tạo bản sao hoặc xử lý nháp trước khi rời ghi chú.', 'err');
      return false;
    }
    const editVersion = editVersionRef.current;
    const noteId = selected.id;
    const start = scope();
    const backedUp = !!userId && cacheLocalDraft(userId, noteId, { ...draft, savedAt: Date.now() });
    clearTimeout(saveTimer.current);
    let saved = false;
    try { saved = await saveNote(); } catch {}
    // Do not navigate away if a new keystroke arrived during the await,
    // even if the older request has already been acknowledged by the server.
    if (!scopeCurrent(start) || editVersionRef.current !== editVersion || selectedIdRef.current !== noteId) {
      toastMsg('Bản nháp vừa thay đổi trong lúc lưu; hãy thử chuyển ghi chú lại.', 'err');
      return false;
    }
    if (saved || backedUp) return true;
    setSaveState('error');
    toastMsg('Bản nháp chưa được lưu an toàn. Vui lòng giữ trang mở và sao chép nội dung.', 'err');
    return false;
  }, [selected, dirty, draft, localDraft, saveNote, userId, toastMsg]);

  // Global shortcuts: palette, quick capture, save, focus mode and drawer.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isDialogActive()) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); setPaletteOpen(o => !o); }
      else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); openCapture(); }
      else if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { if (selected) { e.preventDefault(); saveNote(); } }
      else if (e.key === 'Escape') { if (focusMode) setFocusMode(false); else if (sidebarOpen) setSidebarOpen(false); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [selected, saveNote, focusMode, sidebarOpen, openCapture]);

  async function doSetup(e: React.FormEvent) {
    e.preventDefault(); setAuthErr(''); setAuthBusy(true);
    try { await apiPost('/api/setup', setupForm); setNeedsSetup(false); toastMsg('Đã tạo tài khoản admin. Hãy đăng nhập.'); }
    catch (err: any) { setAuthErr(err.message); }
    finally { setAuthBusy(false); }
  }
  async function doLogin(e: React.FormEvent) {
    e.preventDefault(); setAuthErr(''); setAuthBusy(true);
    try {
      const r = await apiPost('/api/login', loginForm);
      if (r.needs2fa) { setLoginChallenge(r.challenge); setLoginStep('2fa'); return; }
      if (r.needsSetup2fa) { setLoginChallenge(r.challenge); setLoginStep('setup2fa'); return; }
      startSession(r.user, r.csrfToken);
    } catch (err: any) { setAuthErr(err.message); }
    finally { setAuthBusy(false); }
  }
  async function doLogin2fa(e: React.FormEvent) {
    e.preventDefault(); setAuthErr(''); setAuthBusy(true);
    try { const r = await apiPost('/api/login/2fa', { challenge: loginChallenge, code: loginCode }); startSession(r.user, r.csrfToken); setLoginStep('password'); setLoginCode(''); }
    catch (err: any) { setAuthErr(err.message); }
    finally { setAuthBusy(false); }
  }
  async function openSecurity() {
    const sessionEpoch = sessionEpochRef.current;
    setSecurityOpen(true); setSecErr(''); setSecMsg(''); setRecoveryCodes(null); setSetupData(null);
    try {
      const [st, ss] = await Promise.all([apiGet('/api/2fa/status'), apiGet('/api/sessions')]);
      if (sessionEpoch !== sessionEpochRef.current) return;
      setSecStatus(st); setSecSessions(ss);
      if (st.isAdmin) { try { const a = await apiGet('/api/admin/require-2fa'); if (sessionEpoch === sessionEpochRef.current) setSecStatus((s: any) => ({ ...s, require2fa: a.require2fa })); } catch {} }
    } catch (err: any) { if (sessionEpoch === sessionEpochRef.current) setSecErr(err.message); }
  }
  async function startSetup() {
    setSecErr('');
    try {
      const headers = loginChallenge ? { 'X-Setup-Challenge': loginChallenge } : undefined;
      const r = await api('/api/2fa/setup/start', { method: 'POST', headers, body: '{}' });
      setSetupData(r);
    } catch (err: any) { setSecErr(err.message); }
  }
  async function verifySetup() {
    setSecErr(''); setAuthBusy(true);
    try {
      const headers = loginChallenge ? { 'X-Setup-Challenge': loginChallenge } : undefined;
      const r = await api('/api/2fa/setup/verify', { method: 'POST', headers, body: JSON.stringify({ code: setupCode }) });
      setRecoveryCodes(r.recoveryCodes); setSetupData(null); setSetupCode('');
      if (r.user) {
        startSession(r.user, r.csrfToken); setLoginStep('password'); setLoginChallenge('');
        // The login screen unmounts once the user is set, so the fresh
        // recovery codes would never be seen — open Security to show them.
        setSecurityOpen(true);
        toastMsg('Đã bật 2FA. Hãy lưu recovery codes.');
      }
      else { const st = await apiGet('/api/2fa/status'); setSecStatus(st); setSecMsg('Đã bật 2FA. Hãy lưu 10 recovery codes bên dưới — chúng chỉ hiện một lần.'); }
    } catch (err: any) { setSecErr(err.message); }
    finally { setAuthBusy(false); }
  }
  // A revoked session must not leave the old account's editor, notes, or
  // conflict modal visible when another account signs in.
  function clearSessionUi() {
    sessionEpochRef.current++;
    listGate.current.invalidate(); openGate.current.invalidate(); metaGate.current.invalidate();
    openingRef.current = false; loadedListKey.current = ''; cachedSelectionRef.current = null;
    setNotesError(''); setNotesCached(false); setNotesLoading(true);
    setOpeningNote(null); setOpenError(null); setMetaLoading(false); setMetaError('');
    saveSeq.current++;
    editVersionRef.current++;
    selectedIdRef.current = null;
    dirtyRef.current = false;
    syncConflictBlocked.current = false;
    clearTimeout(saveTimer.current);
    clearTimeout(draftBackupTimer.current);
    setSyncConflict(null); setConflictDeferred(false); setRecovery(null);
    setSyncPending(0); setSyncing(false);
    setSelected(null); setListRequested(false); setDraft({ title: '', content: '', tags: '' });
    setDirty(false); setSaveState('idle'); setLastSaved(null);
    setCursor(null);
    setNotes([]); setTreeNotes([]); setNotebooks([]); setTags([]); setTemplates([]);
    setVersions([]); setBacklinks([]); setAttachments([]);
    setSecStatus(null); setSecSessions([]); setRecoveryCodes(null); setSetupData(null);
    setSecErr(''); setSecMsg(''); setConfirm(null); setMoveTarget(null);
    setAiOpen(false); setBackupOpen(false); setSecurityOpen(false); setAppMenuOpen(false); setFocusMode(false);
    setPaletteOpen(false); setTemplatesOpen(false); setTaskCenterOpen(false);
    setQuickCaptureOpen(false); setRenameNb(null); setJoplinOpen(false);
    noteRevisions.current.clear();
    activeUser.current = null;
    setExpectedScope(); setCsrf(''); setOldOwner(null); setDeviceOpen(false);
    setUser(null);
  }
  async function clearDeviceSession() {
    clearOfflineUser();
    const account = user;
    if (userId) clearSyncedOfflineCache(userId);
    clearSessionUi();
    try { await clearDeviceCopy(account); }
    catch { toastMsg('Không thể xác nhận đã xóa bản sao trên thiết bị. Kiểm tra dữ liệu trang web trước khi rời máy.', 'err'); }
  }
  async function doLogout() {
    if (!(await flushPendingSave())) return;
    const pending = userId ? getOfflineDrafts(userId).length : 0;
    const backups = userId ? countLocalDraftBackups(userId) : 0;
    if (backups < 0 || (userId && !canReadOfflineDraftQueue(userId))) {
      toastMsg('Không thể xác minh các bản nháp trên thiết bị. Đã hủy đăng xuất để tránh mất dữ liệu.', 'err');
      return;
    }
    const hasCopy = user.syncScope && await copyInfo(user).then(Boolean).catch(() => false);
    const notice = [
      hasCopy ? 'Đăng xuất sẽ xóa bản sao ghi chú trên thiết bị. Chọn Hủy để xuất JSON trước.' : '',
      pending || backups ? 'Vẫn giữ ' + pending + ' bản nháp chờ đồng bộ và ' + backups + ' bản sao dự phòng trên thiết bị này.' : '',
    ].filter(Boolean).join(' ');
    if (notice && !window.confirm(notice + ' Tiếp tục đăng xuất?')) return;
    // Invalidate in-flight responses before revoking the session.
    sessionEpochRef.current++;
    try { await apiPost('/api/logout', {}); } catch {}
    await clearDeviceSession();
  }
  // Resolve only the exact queued mutation the user saw. A newer backup,
  // a changed queue or an active edit must never be dismissed by a stale click.
  function canResolveSyncConflict(): boolean {
    if (!userId || !syncConflict) return false;
    if (!canReadOfflineDraftQueue(userId)) {
      toastMsg('Không đọc được hàng đợi offline; chưa thể xử lý xung đột an toàn.', 'err');
      return false;
    }
    const item = syncConflict.draft;
    const latest = getOfflineDrafts(userId).find(d => d.noteId === item.noteId) || null;
    const backup = getLocalDraft(userId, item.noteId);
    const hasUnsavedEdits = selectedIdRef.current === item.noteId && dirtyRef.current;
    if (!canFinalizeOfflineDraft(item, latest, backup, hasUnsavedEdits)) {
      if (latest && JSON.stringify(latest) !== JSON.stringify(item)) {
        setSyncConflict({ draft: latest, current: syncConflict.current });
      }
      if (hasDivergentLocalBackup(item, backup) && selectedIdRef.current === item.noteId) {
        setRecovery(backup ? { noteId: item.noteId, backup } : null);
      }
      toastMsg('Có chỉnh sửa hoặc bản nháp dự phòng khác nội dung. Hãy kiểm tra trước khi quyết định xử lý xung đột.', 'err');
      return false;
    }
    return true;
  }

  function finishSyncConflict(note: Note): boolean {
    if (!syncConflict || !canResolveSyncConflict()) return false;
    const item = syncConflict.draft;
    const removed = removeOfflineDraftIfUnchanged(userId, item);
    if (removed !== 'removed') {
      if (removed === 'changed') {
        const latest = getOfflineDrafts(userId).find(d => d.noteId === item.noteId);
        if (latest) setSyncConflict({ draft: latest, current: note });
      }
      toastMsg('Hàng đợi offline đã thay đổi hoặc chưa lưu được. Bản nháp vẫn được giữ.', 'err');
      return false;
    }
    const cleanup = removeLocalDraftIfMatching(userId, item.noteId, item);
    cacheOfflineNote(userId, note);
    noteRevisions.current.set(note.id, note.revision || 1);
    if (selectedIdRef.current === note.id) {
      setSelected(note);
      // The selected ID did not change, so the normal selection effect does
      // not update the editor. Explicitly replace stale conflict content.
      setDraft({ title: note.title, content: note.content, tags: note.tags.join(', ') });
      setDirty(false);
      dirtyRef.current = false;
      setSaveState(cleanup === 'changed' ? 'backup' : 'saved');
      if (cleanup === 'changed') {
        const backup = getLocalDraft(userId, item.noteId);
        setRecovery(backup ? { noteId: item.noteId, backup } : null);
      }
      else setRecovery(null);
    }
    if (cleanup === 'failed') {
      toastMsg('Đã xử lý xung đột trên máy chủ nhưng chưa xóa được bản sao cục bộ. Bản sao vẫn được giữ.', 'err');
    }
    setSyncPending(getOfflineDrafts(userId).length);
    setSyncConflict(null);
    setConflictDeferred(false);
    syncConflictBlocked.current = false;
    window.setTimeout(() => void syncOfflineDrafts(), 0);
    return true;
  }
  async function keepServerConflict() {
    if (!syncConflict) return;
    if (finishSyncConflict(syncConflict.current)) toastMsg('Đã giữ phiên bản trên máy chủ');
  }
  async function overwriteConflictWithOffline() {
    if (!syncConflict || !canResolveSyncConflict()) return;
    const { draft: offlineDraft, current } = syncConflict;
    const beforeVersion = editVersionRef.current;
    try {
      const updated = await apiPut('/api/notes/' + offlineDraft.noteId, {
        title: offlineDraft.title,
        content: offlineDraft.content,
        tags: offlineDraft.tags.split(',').map(tag => tag.trim()).filter(Boolean),
        expected_revision: current.revision,
      });
      if (editVersionRef.current !== beforeVersion) {
        setSyncConflict({ draft: offlineDraft, current: updated });
        toastMsg('Bản nháp đã thay đổi trong lúc lưu lên máy chủ. Chưa xóa bản offline.', 'err');
        return;
      }
      if (finishSyncConflict(updated)) toastMsg('Đã ghi phiên bản offline lên máy chủ');
      else {
        const latest = getOfflineDrafts(userId).find(d => d.noteId === offlineDraft.noteId) || offlineDraft;
        setSyncConflict({ draft: latest, current: updated });
      }
      await Promise.all([loadNotes(), loadAll(), loadTree()]);
    } catch (error: any) {
      const latest = error instanceof ApiError && error.status === 409 ? error.data?.current as Note | undefined : undefined;
      if (latest) setSyncConflict({ draft: offlineDraft, current: latest });
      toastMsg('Chưa xử lý được xung đột: ' + error.message, 'err');
    }
  }
  async function duplicateOfflineConflict() {
    if (!syncConflict || !canResolveSyncConflict()) return;
    const { draft: offlineDraft, current } = syncConflict;
    const beforeVersion = editVersionRef.current;
    try {
      await apiPost('/api/notes', {
        title: (offlineDraft.title || current.title) + ' (bản offline)',
        content: offlineDraft.content,
        notebook_id: current.notebook_id,
        tags: offlineDraft.tags.split(',').map(tag => tag.trim()).filter(Boolean),
      });
      if (editVersionRef.current !== beforeVersion) {
        toastMsg('Đã tạo bản sao, nhưng có chỉnh sửa mới. Hàng đợi cũ vẫn được giữ; không tạo bản sao lần nữa.', 'err');
        return;
      }
      if (finishSyncConflict(current)) toastMsg('Đã giữ bản máy chủ và tạo bản sao offline');
      else toastMsg('Đã tạo bản sao, nhưng hàng đợi vẫn chưa được xử lý. Kiểm tra trước khi thao tác lại.', 'err');
      await Promise.all([loadNotes(), loadAll(), loadTree()]);
    } catch (error: any) {
      toastMsg('Không tạo được bản sao: ' + error.message, 'err');
    }
  }
  async function createNote() {
    const sessionEpoch = sessionEpochRef.current;
    if (!online) {
      if (user?.offlineCreate) setInboxOpen(true);
      else toastMsg('Máy chủ này chưa hỗ trợ tạo ghi chú ngoại tuyến.', 'err');
      return;
    }
    if (!(await flushPendingSave())) return;
    if (sessionEpoch !== sessionEpochRef.current) return;
    const navigation = navigationSnapshot();
    try {
      const n = await apiPost('/api/notes', { title: 'Ghi chú mới', content: '', notebook_id: typeof notebookFilter === 'number' ? notebookFilter : null });
      if (sessionEpoch !== sessionEpochRef.current) return;
      await loadNotes(); loadTree(); if (sessionEpoch !== sessionEpochRef.current) return;
      if (navigationCurrent(navigation)) { cachedSelectionRef.current = null; showNote(n); setSearchTarget(null); } toastMsg('Đã tạo ghi chú');
    } catch (err: any) {
      if (user?.offlineCreate && serverUnavailable(err)) setInboxOpen(true);
      else toastMsg('Không tạo được ghi chú: ' + err.message, 'err');
    }
  }
  async function createQuickCapture(value: { title: string; content: string; notebook_id: number | null }): Promise<boolean> {
    const sessionEpoch = sessionEpochRef.current;
    return submitQuickCaptureSafely(flushPendingSave, async () => {
      if (sessionEpoch !== sessionEpochRef.current) throw new Error('Phiên đăng nhập đã thay đổi');
      const navigation = navigationSnapshot();
      const n = await apiPost('/api/notes', value);
      if (sessionEpoch !== sessionEpochRef.current) throw new Error('Phiên đăng nhập đã thay đổi');
      await Promise.all([loadNotes(), loadTree()]);
      if (sessionEpoch !== sessionEpochRef.current) throw new Error('Phiên đăng nhập đã thay đổi');
      if (navigationCurrent(navigation)) { cachedSelectionRef.current = null; showNote(n); setSearchTarget(null); }
      toastMsg('Đã lưu ghi chú nhanh');
    });
  }
  // AppFlowy workspace: nested pages, templates, icon/cover.
  async function selectNoteById(id: number, searchQuery = '') {
    const epoch = sessionEpochRef.current, request = openGate.current.begin();
    const current = () => epoch === sessionEpochRef.current && openGate.current.isCurrent(request);
    openingRef.current = true; setOpeningNote(id); setOpenError(null);
    try {
      // Selecting the current note again should navigate/search, not silently
      // replace its revision underneath a draft.
      if (id === selectedIdRef.current) {
        const query = searchQuery.trim();
        setSearchTarget(query ? { noteId: id, query, nonce: Date.now() } : null);
        setListRequested(false);
        setSidebarOpen(false);
        focusCompactEditor();
        return;
      }
      if (!(await flushPendingSave()) || !current()) return;
      const origin = scope(), version = editVersionRef.current;
      let fromDevice = !online;
      let n: Note | null;
      try { n = fromDevice ? await deviceNote(user, id) : await apiGet(`/api/notes/${id}`); }
      catch (error) {
        if (!serverUnavailable(error)) throw error;
        fromDevice = true;
        n = await deviceNote(user, id);
      }
      if (!current()) return;
      if (!scopeCurrent(origin) || editVersionRef.current !== version) {
        toastMsg('Ghi chú vừa thay đổi. Hãy thử mở lại để không mất nội dung.', 'err'); return;
      }
      if (!n) throw new Error('Ghi chú chưa có trên thiết bị. Hãy mở một lần khi có mạng.');
      if (!fromDevice && userId) cacheOfflineNote(userId, n);
      cachedSelectionRef.current = fromDevice ? n.id : null;
      showNote(n);
      const query = searchQuery.trim();
      setSearchTarget(query ? { noteId: id, query, nonce: Date.now() } : null);
      setSidebarOpen(false);
      try { localStorage.setItem('hn-selected-id', String(id)); } catch {}
    } catch (error: any) {
      if (current()) setOpenError({ id, query: searchQuery, message: 'Không mở được ghi chú: ' + (error?.message || 'Lỗi kết nối') });
    } finally {
      if (current()) { openingRef.current = false; setOpeningNote(null); }
    }
  }
  async function createChildNote(parentId: number) {
    const sessionEpoch = sessionEpochRef.current;
    if (!online) { toastMsg('Tạo trang con cần kết nối mạng.', 'err'); return; }
    if (!(await flushPendingSave())) return;
    if (sessionEpoch !== sessionEpochRef.current) return;
    const navigation = navigationSnapshot();
    try {
      const n = await apiPost('/api/notes', { title: 'Trang con mới', content: '', parent_note_id: parentId });
      if (sessionEpoch !== sessionEpochRef.current) return;
      await loadNotes(); loadTree(); if (sessionEpoch !== sessionEpochRef.current) return;
      if (navigationCurrent(navigation)) { cachedSelectionRef.current = null; showNote(n); setSearchTarget(null); } toastMsg('Đã tạo trang con');
    } catch (err: any) { toastMsg('Không tạo được trang con: ' + err.message, 'err'); }
  }
  async function moveNote(dragId: number, parentId: number | null, beforeId: number | null, afterId: number | null, notebookId?: number | null) {
    try {
      await apiPost(`/api/notes/${dragId}/move`, { parent_note_id: parentId, before_id: beforeId, after_id: afterId, ...(notebookId !== undefined ? { notebook_id: notebookId } : {}) });
      loadTree(); loadNotes(); toastMsg('Đã di chuyển trang');
    } catch (err: any) { toastMsg('Không di chuyển được: ' + err.message, 'err'); }
  }
  async function createFromTemplate(t: Template) {
    const sessionEpoch = sessionEpochRef.current;
    if (!online) { toastMsg('Tạo từ mẫu cần kết nối mạng.', 'err'); return; }
    if (!(await flushPendingSave())) return;
    if (sessionEpoch !== sessionEpochRef.current) return;
    const navigation = navigationSnapshot();
    try {
      const n = await apiPost('/api/notes/from-template', { templateId: t.id, notebook_id: typeof notebookFilter === 'number' ? notebookFilter : null });
      if (sessionEpoch !== sessionEpochRef.current) return;
      await loadNotes(); loadTree(); if (sessionEpoch !== sessionEpochRef.current) return;
      if (navigationCurrent(navigation)) { cachedSelectionRef.current = null; showNote(n); setSearchTarget(null); } toastMsg(`Đã tạo ghi chú từ mẫu “${t.title}”`);
    } catch (err: any) { toastMsg('Không tạo được từ mẫu: ' + err.message, 'err'); }
  }
  async function saveAsTemplate(title: string) {
    if (!selected) return;
    try {
      await apiPost('/api/templates', { fromNoteId: selected.id, title });
      loadTemplates(); toastMsg('Đã lưu mẫu');
    } catch (err: any) { toastMsg('Không lưu được mẫu: ' + err.message, 'err'); }
  }
  async function updateNoteMetadata(id: number, patch: Record<string, unknown>, fallbackRevision?: number) {
    const start = scope();
    const run = async () => {
      if (start.epoch !== sessionEpochRef.current) return false;
      try {
        const revision = noteRevisions.current.get(id) || fallbackRevision;
        const u: Note = await apiPut('/api/notes/' + id, { ...patch, ...(revision ? { expected_revision: revision } : {}) });
        if (start.epoch !== sessionEpochRef.current) return false;
        if (scopeCurrent(start) && start.noteId === id) {
          noteRevisions.current.set(id, u.revision || 1);
          setSelected(prev => prev?.id === id ? u : prev);
          void loadMeta(id);
        }
        void loadNotes(); void loadTree();
        return true;
      } catch (error: any) {
        if (start.epoch === sessionEpochRef.current) toastMsg('Không cập nhật được ghi chú: ' + error.message, 'err');
        return false;
      }
    };
    const pending = saveQueue.current.then(run, run);
    saveQueue.current = pending.then(() => undefined, () => undefined);
    return pending;
  }
  async function changeIcon(icon: string | null) {
    if (selected) await updateNoteMetadata(selected.id, { icon }, selected.revision);
  }
  async function setCover(file: File) {
    if (!selected) return;
    const start = scope(), id = selected.id;
    const att = await uploadAttachment(file);
    if (!att || !scopeCurrent(start)) return;
    if (await updateNoteMetadata(id, { cover_attachment_id: att.id }, selected.revision) && scopeCurrent(start)) toastMsg('Đã đặt ảnh bìa');
  }
  async function clearCover() {
    if (!selected) return;
    const start = scope();
    if (await updateNoteMetadata(selected.id, { cover_attachment_id: null }, selected.revision) && scopeCurrent(start)) toastMsg('Đã xóa ảnh bìa');
  }
  async function createNotebook() {
    if (!online) { toastMsg('Tạo notebook cần kết nối mạng.', 'err'); return; }
    if (!newNotebook.trim()) return;
    try { await apiPost('/api/notebooks', { title: newNotebook.trim() }); setNewNotebook(''); loadAll(); }
    catch (err: any) { toastMsg('Không tạo được notebook: ' + err.message, 'err'); }
  }
  async function uploadAttachment(file: File): Promise<any> {
    if (!selected) return null;
    if (!online) { toastMsg('Đính kèm file cần kết nối mạng.', 'err'); return null; }
    const start = scope();
    if (start.noteId !== selected.id || recoveryRef.current?.noteId === selected.id) return null;
    const id = selected.id;
    const fd = new FormData(); fd.append('file', file);
    try {
      const att = await api('/api/notes/' + id + '/attachments', { method: 'POST', body: fd });
      if (start.epoch !== sessionEpochRef.current) return null;
      if (!scopeCurrent(start) || recoveryRef.current?.noteId === id) {
        toastMsg('File đã tải vào ghi chú gốc; không chèn vào ghi chú đang mở.');
        return null;
      }
      void loadMeta(id); toastMsg('Đã tải lên file đính kèm'); return att;
    } catch (e: any) { if (start.epoch === sessionEpochRef.current) toastMsg('Upload lỗi: ' + e.message, 'err'); return null; }
  }
  async function importMd(file: File) {
    if (!online) { toastMsg('Import Markdown cần kết nối mạng.', 'err'); return; }
    // Markdown-first: upload the original .md bytes untouched. Do not parse
    // and reserialize through Tiptap just to import existing notes.
    await doImportMd(file);
  }
  async function doImportMd(file: File) {
    const sessionEpoch = sessionEpochRef.current;
    const fd = new FormData(); fd.append('file', file);
    if (!(await flushPendingSave())) return;
    if (sessionEpoch !== sessionEpochRef.current) return;
    const navigation = navigationSnapshot();
    try {
      const n = await api('/api/import', { method: 'POST', body: fd });
      if (sessionEpoch !== sessionEpochRef.current) return;
      await loadNotes(); loadTree(); if (sessionEpoch !== sessionEpochRef.current) return;
      if (navigationCurrent(navigation)) { cachedSelectionRef.current = null; showNote(n); setSearchTarget(null); } toastMsg('Đã import Markdown');
    }
    catch (e: any) { toastMsg('Import lỗi: ' + e.message, 'err'); }
  }
  async function importMdFolder(fileList: FileList) {
    const sessionEpoch = sessionEpochRef.current;
    if (!online) { toastMsg('Import thư mục cần kết nối mạng.', 'err'); return; }
    const selectedFiles = Array.from(fileList);
    const markdownFiles = selectedFiles.filter(file => /\.md$/i.test(file.name) && !!(file as any).webkitRelativePath);
    if (markdownFiles.length === 0) { toastMsg('Thư mục không có file Markdown (.md)', 'err'); return; }
    if (markdownFiles.length > 1000) { toastMsg('Tối đa 1.000 file Markdown mỗi lần import', 'err'); return; }
    const totalBytes = markdownFiles.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > 95 * 1024 * 1024) { toastMsg('Thư mục Markdown vượt giới hạn 95MB', 'err'); return; }
    if (markdownFiles.some(file => file.size > 5 * 1024 * 1024)) { toastMsg('Mỗi file Markdown phải nhỏ hơn 5MB', 'err'); return; }

    const paths = markdownFiles.map(file => String((file as any).webkitRelativePath || file.name));
    const form = new FormData();
    markdownFiles.forEach(file => form.append('files', file, file.name));
    form.append('paths', JSON.stringify(paths));
    if (!(await flushPendingSave())) return;
    if (sessionEpoch !== sessionEpochRef.current) return;
    const navigation = navigationSnapshot();
    setFolderImportBusy(true);
    toastMsg(`Đang import ${markdownFiles.length} file Markdown…`);
    try {
      const result = await api('/api/import/folder', { method: 'POST', body: form });
      if (sessionEpoch !== sessionEpochRef.current) return;
      setFilter(''); setTagFilter(''); setNotebookFilter(result.rootNotebookId);
      await Promise.all([loadAll(), loadTree()]);
      if (sessionEpoch !== sessionEpochRef.current) return;
      if (result.firstNote && navigationCurrent(navigation)) { cachedSelectionRef.current = null; showNote(result.firstNote); setSearchTarget(null); }
      toastMsg(`Đã import ${result.notesCreated} ghi chú vào ${result.notebooksCreated} notebook`);
    } catch (e: any) {
      toastMsg('Import thư mục lỗi: ' + e.message, 'err');
    } finally {
      setFolderImportBusy(false);
    }
  }
  async function toggleNoteFlag(n: Note, field: 'is_pinned' | 'is_favorite') {
    await updateNoteMetadata(n.id, { [field]: !n[field] }, n.revision);
  }
  function toggleTask(line: number, snapshot: string): boolean {
    if (!selected || localDraft || draft.content !== snapshot) return false;
    const next = toggleTaskAtLine(snapshot, line);
    if (next === null) return false;
    setDraft({ ...draft, content: next });
    markDirty(true);
    return true;
  }
  function reviewedRecovery(): LocalDraftBackup | null {
    if (!selected || !localDraft || !userId) return null;
    const latest = getLocalDraft(userId, selected.id);
    if (!recoveryMatches(localDraft, latest)) {
      if (latest) setRecovery({ noteId: selected.id, backup: latest });
      toastMsg('Bản nháp đã thay đổi hoặc không đọc được. Hãy kiểm tra lại trước khi quyết định.', 'err');
      return null;
    }
    return latest;
  }
  function restoreLocalDraft(): boolean {
    const latest = reviewedRecovery();
    if (!latest || !localDraft) return false;
    if (!canReadOfflineDraftQueue(userId) ||
        getOfflineDrafts(userId).some(item => item.noteId === selected?.id && !sameDraftContent(item, latest))) {
      toastMsg('Còn bản offline khác nội dung. Hãy tạo bản sao của nháp, rồi xử lý bản sao cục bộ để giữ cả hai bản.', 'err');
      return false;
    }
    if (!canRestoreRecovery(localDraft, latest, draft, dirtyRef.current)) {
      toastMsg('Editor có nội dung chưa lưu khác bản nháp. Hãy tạo bản sao nháp trước.', 'err');
      return false;
    }
    clearTimeout(saveTimer.current); clearTimeout(draftBackupTimer.current);
    setDraft({ title: latest.title, content: latest.content, tags: latest.tags });
    markDirty(true); setRecovery(null);
    toastMsg('Đã đưa bản nháp vào editor; đang chờ lưu');
    return true;
  }
  function discardLocalDraft(): boolean {
    if (!selected || !userId || !localDraft) return false;
    if (!window.confirm('Bỏ bản nháp dự phòng trên thiết bị? Hàng đợi offline (nếu có) vẫn được giữ. Hành động này không thể hoàn tác.')) return false;
    const latest = reviewedRecovery();
    if (!latest || removeLocalDraftIfMatching(userId, selected.id, latest) !== 'removed') {
      toastMsg('Không thể xóa đúng bản nháp đã xem. Bản nháp vẫn được giữ.', 'err');
      return false;
    }
    setRecovery(null);
    if (!dirtyRef.current) setSaveState('idle');
    return true;
  }
  async function copyLocalDraft(): Promise<boolean> {
    if (!online || !selected || recoveryCopyBusy.current) return false;
    const latest = reviewedRecovery();
    if (!latest) return false;
    const epoch = sessionEpochRef.current;
    recoveryCopyBusy.current = true;
    try {
      await apiPost('/api/notes', { title: (latest.title || 'Ghi chú') + ' (bản nháp)', content: latest.content,
        tags: latest.tags.split(',').map(tag => tag.trim()).filter(Boolean), notebook_id: selected.notebook_id });
      if (epoch !== sessionEpochRef.current) return false;
      toastMsg('Đã tạo ghi chú bản sao; bản nháp gốc vẫn được giữ');
      void loadNotes(); void loadAll(); void loadTree();
      return true;
    } catch (error: any) {
      if (epoch === sessionEpochRef.current) toastMsg('Không tạo được bản sao: ' + error.message, 'err');
      return false;
    } finally { recoveryCopyBusy.current = false; }
  }
  // AI result insertion: the AI panel never writes to a note by itself —
  // the user chooses append (default) or replace (rewrite/spellcheck).
  function insertAIResult(text: string, mode: 'append' | 'replace') {
    if (!selected) { toastMsg('Hãy mở một ghi chú trước', 'err'); return; }
    if (localDraft) { toastMsg('Hãy xử lý bản nháp được bảo vệ trước khi chèn nội dung.', 'err'); return; }
    const content = mode === 'replace' ? text : (draft.content ? draft.content.replace(/\s+$/, '') + '\n\n' + text : text);
    setDraft({ ...draft, content });
    markDirty(true);
  }
  async function trashNote(n: Note, restore = false) {
    const start = scope();
    if (start.noteId === n.id && !(await flushPendingSave())) return;
    const navigation = navigationSnapshot();
    if (start.epoch !== sessionEpochRef.current) return;
    try {
      await apiPost(`/api/notes/${n.id}/${restore ? 'restore' : 'trash'}`, {});
      if (start.epoch !== sessionEpochRef.current) return;
      toastMsg(restore ? 'Đã khôi phục' : 'Đã chuyển vào thùng rác');
      if (start.noteId === n.id && navigationCurrent(navigation)) {
        setSelected(null);
        try { localStorage.removeItem('hn-selected-id'); } catch {}
      }
      loadNotes(); loadTree();
    }
    catch (err: any) { toastMsg('Không chuyển được vào thùng rác: ' + err.message, 'err'); }
  }

  async function installApp() {
    if (installPrompt) {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      setInstallPrompt(null);
      return;
    }
    toastMsg('Mở menu trình duyệt rồi chọn “Thêm vào màn hình chính”. PWA cần HTTPS hoặc localhost.', 'err');
  }

  const sidebarHandlers = useStableHandlers({
    onSelectNotebook: (id: NotebookFilter) => { setNotebookFilter(id); setFilter(''); setTagFilter(''); showNoteList(); },
    setNewNotebook, onCreateNotebook: createNotebook,
    setFilter: (value: Filter) => { setFilter(value); if (value) { setNotebookFilter(null); setTagFilter(''); } showNoteList(); },
    setTagFilter: (value: string) => { setTagFilter(value); setFilter(''); showNoteList(); },
    onCreateNote: createNote, onOpenSecurity: openSecurity, onImport: importMd, onImportFolder: importMdFolder,
    onLogout: doLogout, onCloseMobile: () => setSidebarOpen(false),
    onRenameNotebook: (nb: Notebook) => setRenameNb({ nb, title: nb.title }),
    onDeleteNotebook: (nb: Notebook) => setConfirm({ type: 'delete-notebook', nb }),
    onOpenBackup: () => setBackupOpen(true), onOpenAI: () => setAiOpen(true), onOpenTasks: () => setTaskCenterOpen(true),
    onSelectNote: (n: TreeNote) => { void selectNoteById(n.id); },
    onMoveNote: moveNote, onCreateChildNote: createChildNote, onOpenMoveMenu: (n: TreeNote) => setMoveTarget(n),
    onCreateFromTemplate: createFromTemplate, onOpenTemplates: () => setTemplatesOpen(true), onInstallApp: installApp,
  });
  const listHandlers = useStableHandlers({
    onSearch: () => setPaletteOpen(true), onLibrary: () => setSidebarOpen(true), onCapture: openCapture,
    onSelectNotebook: (id: NotebookFilter) => { setNotebookFilter(id); setFilter(''); setTagFilter(''); },
    onRetry: () => { void loadNotes(); }, onLoadMore: () => { void loadMoreNotes(); },
    onSelect: (n: Note) => { void selectNoteById(n.id); }, onCreateNote: createNote,
    onTogglePin: (n: Note) => { void toggleNoteFlag(n, 'is_pinned'); },
    onToggleFav: (n: Note) => { void toggleNoteFlag(n, 'is_favorite'); },
    onTrash: (n: Note) => { void trashNote(n); }, onCollapse: () => setNoteListCollapsed(true),
  });

  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
  const filterLabel = filter === 'recent' ? 'Gần đây' : filter === 'favorites' ? 'Yêu thích' : filter === 'pinned' ? 'Đã ghim' : filter === 'trash' ? 'Thùng rác'
    : notebookFilter === 'unfiled' ? 'Chưa phân loại'
      : notebookFilter !== null ? (notebooks.find(n => n.id === notebookFilter)?.title ?? 'Notebook') : tagFilter ? `#${tagFilter}` : 'Tất cả ghi chú';

  if (!user) {
    return (
      <>
        {oldOwner && <button type="button" className="fixed top-3 right-3 z-50 rounded-xl bg-accent px-4 py-3 text-sm text-white" onClick={async () => {
          if (!window.confirm('Máy chủ đã thay đổi hoặc không phản hồi. Xuất bản sao cũ chỉ trên thiết bị riêng này?')) return;
          try { await exportCopy(oldOwner, undefined, () => !activeUser.current); }
          catch (e) { toastMsg(deviceError(e), 'err'); }
        }}>Xuất bản sao cũ</button>}
        <LoginView needsSetup={needsSetup} loginStep={loginStep} setLoginStep={setLoginStep}
          setupForm={setupForm} setSetupForm={setSetupForm} loginForm={loginForm} setLoginForm={setLoginForm}
          loginCode={loginCode} setLoginCode={setLoginCode} setupData={setupData} setupCode={setupCode} setSetupCode={setSetupCode}
          recoveryCodes={recoveryCodes} authErr={authErr} secErr={secErr} theme={theme} setTheme={setTheme} authBusy={authBusy}
          onSetup={doSetup} onLogin={doLogin} onLogin2fa={doLogin2fa} onStartSetup={startSetup} onVerifySetup={verifySetup}
          onCopied={() => toastMsg('Đã copy recovery codes')} />
        <Toast msg={toast.msg} kind={toast.kind} />
      </>
    );
  }

  return (
    <div ref={workspaceRef} className="hn-workspace flex flex-col bg-bg text-ink overflow-hidden">
      {user.offlineCreate && user.syncScope && <OfflineInbox key={user.syncScope} user={user} open={inboxOpen}
        close={() => setInboxOpen(false)} show={() => setInboxOpen(true)} online={online}
        refresh={() => { void loadNotes(); void loadTree(); }} />}
      <DeviceCopyPanel key={user.syncScope || userId} user={user} open={deviceOpen} close={() => setDeviceOpen(false)}
        edit={dirty && selected ? { noteId: selected.id, baseRevision: selected.revision, ...draft } : undefined}
        openNote={id => { void selectNoteById(id); }} />
      <header className="hn-app-header relative shrink-0 flex items-center gap-1.5 border-b border-line bg-surface">
        <button type="button" className={`${focusMode ? 'hidden' : 'xl:hidden inline-flex'} min-w-[44px] min-h-[44px] items-center justify-center rounded-[10px] text-muted hover:bg-hover`} onClick={() => setSidebarOpen(true)} aria-label="Mở menu" aria-haspopup="dialog" aria-expanded={sidebarOpen}><Menu size={20} /></button>
        <button type="button" className={`${focusMode ? 'hidden' : 'hidden xl:inline-flex'} min-w-[44px] min-h-[44px] items-center justify-center rounded-[10px] text-muted hover:bg-hover`} onClick={() => setSidebarCollapsed(c => !c)} title={sidebarCollapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar'} aria-label={sidebarCollapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar'}><PanelLeft size={18} /></button>
        <div className="min-w-0 flex-1 pl-1 sm:pl-2">
          <span className="block truncate font-display font-semibold text-[23px] leading-none tracking-tight">HomeNotes</span>
        </div>
        {syncConflict && conflictDeferred && (
          <button type="button" onClick={() => setConflictDeferred(false)}
            className="min-h-[40px] px-2.5 rounded-[10px] bg-warningsoft text-warning text-xs font-medium"
            aria-label="Mở lại xung đột đồng bộ">Xung đột · Xem lại</button>
        )}
        {!focusMode && <div className={selected && !listRequested ? 'contents' : 'hidden lg:contents'}>
        <button type="button" onClick={() => setPaletteOpen(true)} title="Tìm kiếm / Command Palette (Ctrl+K)" aria-label="Tìm kiếm"
          className="min-h-[44px] hidden sm:flex items-center gap-2 px-3 rounded-xl border border-line bg-surface text-sm text-muted hover:border-linestrong hover:text-ink">
          <Search size={15} /><span className="hidden md:inline">Tìm trong ghi chú…</span><kbd className="hidden md:inline text-[11px] px-1.5 py-0.5 rounded bg-bg border border-line">Ctrl K</kbd>
        </button>
        <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Tìm kiếm" className="sm:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[10px] text-muted hover:bg-hover"><Search size={19} /></button>
        <button type="button" onClick={createNote} aria-label="Tạo ghi chú mới" title="Ghi chú mới"
          className="min-w-[44px] min-h-[44px] sm:px-4 inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent hover:brightness-110 text-white text-sm font-semibold"><Plus size={18} /><span className="hidden sm:inline">Ghi chú mới</span></button>
        </div>}
        {focusMode ? <button type="button" className="min-h-[40px] px-2.5 text-sm rounded-lg bg-hover shrink-0" onClick={() => setFocusMode(false)}>Thoát Focus</button> :
          <>
            <button ref={appMenuAnchor} type="button" onClick={() => setAppMenuOpen(v => !v)} aria-label="Menu ứng dụng" aria-haspopup="menu" aria-expanded={appMenuOpen}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"><MoreHorizontal size={20} /></button>
            <MenuPopover open={appMenuOpen} anchorEl={appMenuAnchor.current} onClose={() => setAppMenuOpen(false)} align="right" width={220} label="Menu ứng dụng">
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setAppMenuOpen(false); setThemePickerOpen(true); }}>
                <Palette size={17} /> Chọn giao diện
              </button>
              {user.offlineCreate && <button type="button" role="menuitem" className="w-full flex items-center p-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setAppMenuOpen(false); setInboxOpen(true); }}>Ghi chú ngoại tuyến</button>}
              {user.joplinSync && <button type="button" role="menuitem" className="w-full flex items-center p-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setAppMenuOpen(false); setJoplinOpen(true); }}>Đồng bộ Joplin</button>}
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setAppMenuOpen(false); setDeviceOpen(true); }}>Bản sao trên thiết bị</button>
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 p-2 rounded-lg text-sm hover:bg-hover" onClick={() => { setAppMenuOpen(false); void openSecurity(); }}>Bảo mật &amp; 2FA</button>
              <button type="button" role="menuitem" className="w-full flex items-center gap-2 p-2 rounded-lg text-sm text-danger hover:bg-hover" onClick={() => { setAppMenuOpen(false); void doLogout(); }}><LogOut size={16} /> Đăng xuất</button>
            </MenuPopover>
          </>}
        <div role="status" className="pointer-events-none absolute top-full right-[max(0.75rem,env(safe-area-inset-right))] z-20 mt-2">
          {openingNote !== null && openingNote === visibleOpeningNote && (
            <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-muted shadow-sm">
              <Loader2 size={14} aria-hidden="true" className="motion-safe:animate-spin" /> Đang mở ghi chú…
            </span>
          )}
        </div>
      </header>
      {openError && <div role="alert" className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-2 bg-dangersoft text-danger text-xs">
        <span className="flex-1">{openError.message}</span>
        <button type="button" className="underline min-h-[32px]" onClick={() => void selectNoteById(openError.id, openError.query)}>Thử lại</button>
        <button type="button" className="min-h-[32px]" onClick={() => setOpenError(null)}>Đóng</button>
      </div>}

      <div className="hn-workspace-body flex-1 min-h-0 flex overflow-hidden">
        {!focusMode && (
          <>
            <Sidebar {...sidebarHandlers} notebooks={notebooks} notebookFilter={notebookFilter}
              newNotebook={newNotebook} filter={filter} tags={tags} tagFilter={tagFilter} folderImportBusy={folderImportBusy}
              user={user} mobileOpen={sidebarOpen && !wideWorkspace} collapsed={sidebarCollapsed} desktop={wideWorkspace}
              width={sidebarCollapsed ? 68 : sidebarWidth} treeNotes={treeNotes} selectedNoteId={selected?.id ?? null}
              templates={templates} installAvailable={!standalone} syncPending={syncPending} syncing={syncing} />
            {wideWorkspace && !sidebarCollapsed && <ResizeHandle onResize={dx => {
              if (sidebarCollapsed) return;
              setSidebarWidth(prev => {
                const w = Math.min(360, Math.max(200, prev + dx));
                try { localStorage.setItem('hn-sidebar-w', String(w)); } catch {}
                return w;
              });
            }} />}
          </>
        )}
        {!focusMode && (
          <>
            <div className={`${selected && !listRequested ? 'hidden' : 'contents'} ${noteListCollapsed ? 'lg:hidden' : 'lg:contents'}`}>
              <NoteList {...listHandlers} notes={notes} notebooks={notebooks} notebookFilter={notebookFilter}
                hasMore={hasMore && loadedListKey.current === listKey} loadingMore={loadingMore}
                loading={notesLoading || (loadedListKey.current !== listKey && !notesError)} error={notesError} cached={notesCached} selectedId={selected?.id ?? null} width={noteListWidth}
                filterLabel={filterLabel} sort={sort} setSort={setSort} />
            </div>
            {!noteListCollapsed && <div className="hidden lg:contents"><ResizeHandle onResize={dx => {
              setNoteListWidth(prev => {
                const w = Math.min(480, Math.max(240, prev + dx));
                try { localStorage.setItem('hn-notelist-w', String(w)); } catch {}
                return w;
              });
            }} /></div>}
          </>
        )}
        {!focusMode && noteListCollapsed && (
          <div className="hidden lg:flex w-10 shrink-0 flex-col items-center pt-3 border-r border-line bg-surface">
            <button type="button" title="Mở lại danh sách ghi chú" aria-label="Mở lại danh sách ghi chú"
              onClick={() => setNoteListCollapsed(false)}
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[10px] text-muted hover:bg-hover">
              <PanelLeft size={18} />
            </button>
          </div>
        )}
        <div className={focusMode || (selected && !listRequested) ? 'contents' : 'hidden lg:contents'}>
          <EditorPane key={userId + ':' + (selected?.id ?? 'none')} note={selected} draft={draft} setDraft={setDraft} setDirty={markDirty} dirty={dirty} saveState={saveState} lastSaved={lastSaved}
            onSave={() => saveNote()} notebooks={notebooks}
            onChangeNotebook={async id => { if (selected) await updateNoteMetadata(selected.id, { notebook_id: id }, selected.revision); }}
            onToggleFav={() => selected && toggleNoteFlag(selected, 'is_favorite')}
            onTogglePin={() => selected && toggleNoteFlag(selected, 'is_pinned')}
            onTrash={() => { if (selected) void trashNote(selected); }}
            onRestore={() => { if (selected) void trashNote(selected, true); }}
            onRequestDelete={() => { if (selected) setConfirm({ type: 'delete-note', noteId: selected.id }); }}
            view={view} setView={setView} focusMode={focusMode} onToggleFocus={() => setFocusMode(f => !f)} dark={dark}
            versions={versions} backlinks={backlinks} attachments={attachments} metaLoading={metaLoading} metaError={metaError}
            onRetryMeta={() => { if (selected) void loadMeta(selected.id); }} showVersions={showVersions} setShowVersions={setShowVersions}
            onRestoreVersion={async vid => {
              if (!selected) return false;
              const noteId = selected.id;
              const start = scope();
              const editVersion = editVersionRef.current;
              const sessionEpoch = sessionEpochRef.current;
              if (!window.confirm('Khôi phục phiên bản cũ sẽ thay nội dung hiện tại trên máy chủ. Phiên bản hiện tại sẽ được giữ trong lịch sử. Tiếp tục?')) return false;
              if (!(await flushPendingSave())) return false;
              if (!scopeCurrent(start) || sessionEpoch !== sessionEpochRef.current || selectedIdRef.current !== noteId || editVersionRef.current !== editVersion) return false;
              if (!canReadOfflineDraftQueue(userId) ||
                  getOfflineDrafts(userId).some(d => d.noteId === noteId) ||
                  getLocalDraft(userId, noteId)) {
                toastMsg('Ghi chú còn bản nháp offline hoặc bản sao dự phòng. Hãy đồng bộ hay xử lý nháp trước khi khôi phục lịch sử.', 'err');
                return false;
              }
              try {
                const u = await apiPost(`/api/notes/${noteId}/versions/${vid}/restore`, {});
                if (!scopeCurrent(start) || sessionEpoch !== sessionEpochRef.current || selectedIdRef.current !== noteId ||
                    editVersionRef.current !== editVersion) {
                  toastMsg('Phiên bản đã được khôi phục trên máy chủ, nhưng editor đã thay đổi. Hãy kiểm tra trước khi tiếp tục.', 'err');
                  return false;
                }
                setSelected(u);
                setDraft({ title: u.title, content: u.content, tags: u.tags.join(', ') });
                setDirty(false); dirtyRef.current = false; setSaveState('saved');
                noteRevisions.current.set(noteId, u.revision || 1);
                loadMeta(noteId);
                toastMsg('Đã khôi phục phiên bản'); return true;
              } catch (error: any) {
                toastMsg('Khôi phục phiên bản thất bại: ' + error.message, 'err'); return false;
              }
            }}
            onUploadAttachment={uploadAttachment}
            onDeleteAttachment={async id => {
              const start = scope();
              try { await apiDel(`/api/attachments/${id}`); if (scopeCurrent(start) && start.noteId) void loadMeta(start.noteId); }
              catch (error: any) { if (scopeCurrent(start)) toastMsg('Không xóa được file: ' + error.message, 'err'); }
            }}
            onSelectNote={n => selectNoteById(n.id)} onBackToList={showNoteList} onCreateNote={createNote} online={online}
            localDraft={localDraft} onRestoreLocalDraft={restoreLocalDraft} onDiscardLocalDraft={discardLocalDraft} onCopyLocalDraft={copyLocalDraft} onToggleTask={toggleTask} onOpenAI={() => setAiOpen(true)}
            ancestors={ancestors} onChangeIcon={changeIcon} onSetCover={setCover} onClearCover={clearCover}
            onSaveAsTemplate={() => { if (selected) saveAsTemplate(selected.title); }}
            searchRequest={searchTarget?.noteId === selected?.id ? searchTarget : null} onClearSearch={() => setSearchTarget(null)}
            syncPending={!!selected && getOfflineDrafts(userId).some(item => item.noteId === selected.id)} />
        </div>
      </div>

      <Suspense fallback={null}>
      <ThemePicker open={themePickerOpen} onClose={() => setThemePickerOpen(false)} value={theme} onChange={setTheme} />
      {aiOpen && <AIPanel open onClose={() => setAiOpen(false)}
        note={selected ? { ...selected, title: draft.title, content: draft.content } : null}
        notes={notes} onInsertResult={insertAIResult} toast={toastMsg} />}

      {paletteOpen && <CommandPalette open user={user} onClose={() => setPaletteOpen(false)}
        onSelectNote={(n, query) => { selectNoteById(n.id, query); }} onCreateNote={createNote}
        onQuickCapture={openCapture} onOpenTasks={() => setTaskCenterOpen(true)}
        onGoFilter={f => { setFilter(f); setNotebookFilter(null); setTagFilter(''); showNoteList(); }}
        onGoNotebook={id => { setNotebookFilter(id); setFilter(''); setTagFilter(''); showNoteList(); }}
        onSetTheme={setTheme} onOpenSecurity={openSecurity} notebooks={notebooks} />}

      {securityOpen && <SecurityPanel open onClose={() => { setSecurityOpen(false); setRecoveryCodes(null); setSetupData(null); setSetupCode(''); }} secStatus={secStatus} secSessions={secSessions}
        authBusy={authBusy} onClearRecoveryCodes={() => setRecoveryCodes(null)}
        setupData={setupData} setupCode={setupCode} setSetupCode={setSetupCode} recoveryCodes={recoveryCodes} secErr={secErr} secMsg={secMsg}
        disableForm={disableForm} setDisableForm={setDisableForm} regenForm={regenForm} setRegenForm={setRegenForm} pwForm={pwForm} setPwForm={setPwForm}
        onStartSetup={startSetup} onVerifySetup={verifySetup}
        onRegenerate={async () => { setSecErr(''); try { const r = await apiPost('/api/2fa/recovery/regenerate', regenForm); setRecoveryCodes(r.recoveryCodes); setSecMsg('Đã tạo bộ recovery codes mới.'); } catch (err: any) { setSecErr(err.message); } }}
        onRequestDisable={() => setConfirm({ type: 'disable-2fa' })}
        onChangePassword={async () => { setSecErr(''); try { await apiPost('/api/change-password', { currentPassword: pwForm.current, newPassword: pwForm.next, code: pwForm.code }); setPwForm({ current: '', next: '', code: '' }); setSecMsg('Đã đổi mật khẩu. Các phiên khác đã bị đăng xuất.'); } catch (err: any) { setSecErr(err.message); } }}
        onLogoutAll={() => setConfirm({ type: 'logout-all' })}
        onToggleRequire2fa={async v => { try { const r = await apiPost('/api/admin/require-2fa', { require2fa: v }); setSecStatus((s: any) => ({ ...s, require2fa: r.require2fa })); } catch (err: any) { setSecErr(err.message); } }} />}
      {backupOpen && <BackupPanel open onClose={() => setBackupOpen(false)} toast={toastMsg} />}
      {joplinOpen && <JoplinPanel close={() => setJoplinOpen(false)} refresh={() => { void loadAll(); void loadTree(); void loadNotes(); }} />}

      {templatesOpen && <TemplatesModal open onClose={() => setTemplatesOpen(false)} templates={templates}
        currentNoteTitle={selected?.title ?? null} onUse={t => { setTemplatesOpen(false); createFromTemplate(t); }}
        onDelete={async id => { try { await apiDel(`/api/templates/${id}`); loadTemplates(); } catch (err: any) { toastMsg('Không xóa được mẫu: ' + err.message, 'err'); } }}
        onSaveCurrent={title => saveAsTemplate(title)} />}
      {taskCenterOpen && <TaskCenter open notebooks={notebooks} onClose={() => setTaskCenterOpen(false)}
        onOpenTask={(task: TaskItem) => { setTaskCenterOpen(false); void selectNoteById(task.noteId, task.text); }} />}
      {quickCaptureOpen && <QuickCapture open online={online} notebooks={notebooks}
        defaultNotebookId={typeof notebookFilter === 'number' ? notebookFilter : null} onClose={() => setQuickCaptureOpen(false)} onSave={createQuickCapture} />}
      </Suspense>

      {/* "Move to" dialog (mobile fallback for drag-drop): pick a destination. */}
      <Modal open={!!moveTarget} onClose={() => setMoveTarget(null)} title={`Di chuyển “${moveTarget?.title ?? ''}” tới…`}>
        <div className="max-h-[60dvh] overflow-y-auto -mx-1 px-1">
          <p className="text-xs text-muted mb-2">Chọn vị trí mới. Trang sẽ trở thành trang con của đích đã chọn (hoặc về gốc của notebook).</p>
          {notebooks.map(nb => (
            <div key={nb.id}>
              <button type="button" className="w-full text-left px-2.5 py-2 rounded-lg text-sm font-medium hover:bg-hover"
                onClick={async () => { if (!moveTarget) return; const t = moveTarget; setMoveTarget(null); await moveNote(t.id, null, null, null, nb.id); }}>
                ⤴ Gốc của notebook “{nb.title}”
              </button>
              {treeNotes.filter(t => t.notebook_id === nb.id).map(t => (
                <MoveDestRow key={t.id} note={t} depth={0} treeNotes={treeNotes} moveTarget={moveTarget}
                  onPick={async parentId => { if (!moveTarget) return; const mt = moveTarget; setMoveTarget(null); await moveNote(mt.id, parentId, null, null); }} />
              ))}
            </div>
          ))}
          <button type="button" className="w-full text-left px-2.5 py-2 rounded-lg text-sm font-medium hover:bg-hover"
            onClick={async () => { if (!moveTarget) return; const t = moveTarget; setMoveTarget(null); await moveNote(t.id, null, null, null, null); }}>
            ⤴ Không notebook (gốc)
          </button>
        </div>
      </Modal>

      <Modal open={!!syncConflict && !conflictDeferred} onClose={() => setConflictDeferred(true)} title="Xung đột đồng bộ" wide>
        {syncConflict && <>
          <p className="text-sm text-muted leading-relaxed">Ghi chú này đã đổi trên máy chủ trong lúc thiết bị offline. Chọn rõ phiên bản cần giữ; không dữ liệu nào bị ghi đè tự động.</p>
          <div className="grid sm:grid-cols-2 gap-3 mt-4">
            <section className="rounded-[12px] border border-line bg-bg p-3 min-w-0">
              <div className="text-xs font-semibold text-muted mb-2">TRÊN MÁY CHỦ · revision {syncConflict.current.revision}</div>
              <div className="font-medium text-sm truncate mb-2">{syncConflict.current.title}</div>
              <pre className="text-xs whitespace-pre-wrap break-words max-h-[34dvh] overflow-y-auto">{syncConflict.current.content || '— trống —'}</pre>
            </section>
            <section className="rounded-[12px] border border-warning/50 bg-warning/5 p-3 min-w-0">
              <div className="text-xs font-semibold text-muted mb-2">BẢN OFFLINE · từ revision {syncConflict.draft.baseRevision}</div>
              <div className="font-medium text-sm truncate mb-2">{syncConflict.draft.title}</div>
              <pre className="text-xs whitespace-pre-wrap break-words max-h-[34dvh] overflow-y-auto">{syncConflict.draft.content || '— trống —'}</pre>
            </section>
          </div>
          <div className="flex flex-col sm:flex-row sm:justify-end gap-2 mt-5">
            <button type="button" className="min-h-[40px] px-4 rounded-[10px] border border-line text-sm font-medium hover:bg-hover" onClick={() => setConflictDeferred(true)}>Để sau · giữ cả hai bản</button>
            <button type="button" className="min-h-[40px] px-4 rounded-[10px] border border-line text-sm font-medium hover:bg-hover" onClick={keepServerConflict}>Giữ bản máy chủ</button>
            <button type="button" className="min-h-[40px] px-4 rounded-[10px] border border-line text-sm font-medium hover:bg-hover" onClick={duplicateOfflineConflict}>Tạo bản sao offline</button>
            <button type="button" className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium hover:brightness-110" onClick={overwriteConflictWithOffline}>Dùng bản offline</button>
          </div>
        </>}
      </Modal>
      <ConfirmDialog open={confirm?.type === 'delete-note'} title="Xóa vĩnh viễn ghi chú?"
        body={<>Ghi chú “{selected?.title}” và các file đính kèm của nó sẽ bị xóa vĩnh viễn và không thể khôi phục.
          {' '}Các trang con còn thuộc nhánh trong thùng rác và tệp đính kèm của chúng cũng sẽ bị xóa. Các nhánh đã khôi phục được giữ lại.</>}
        confirmLabel="Xóa vĩnh viễn" danger
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (!selected || confirm?.type !== 'delete-note' || selected.id !== confirm.noteId) { setConfirm(null); return; }
          const id = confirm.noteId, epoch = sessionEpochRef.current;
          if (!(await flushPendingSave()) || epoch !== sessionEpochRef.current || selectedIdRef.current !== id) return;
          if (!canReadOfflineDraftQueue(userId) || getLocalDraft(userId, id) || getOfflineDrafts(userId).some(item => item.noteId === id)) {
            setConfirm(null); toastMsg('Ghi chú còn bản nháp. Hãy xử lý trước khi xóa vĩnh viễn.', 'err'); return;
          }
          try {
            await apiDel(`/api/notes/${id}`);
            if (epoch !== sessionEpochRef.current) return;
            setConfirm(null);
            if (selectedIdRef.current === id) { try { localStorage.removeItem('hn-selected-id'); } catch {} setSelected(null); }
            void loadNotes(); void loadTree(); toastMsg('Đã xóa vĩnh viễn');
          } catch (err: any) { if (epoch === sessionEpochRef.current) toastMsg('Không xóa được ghi chú: ' + err.message, 'err'); }
        }} />
      <ConfirmDialog open={confirm?.type === 'delete-notebook'} title="Xóa notebook?"
        body={<>Notebook “{confirm && confirm.type === 'delete-notebook' ? confirm.nb.title : ''}” sẽ bị xóa. Các ghi chú trong đó chuyển về “Không notebook”, notebook con chuyển về gốc. Hành động này không thể hoàn tác.</>}
        confirmLabel="Xóa notebook" danger
        onCancel={() => setConfirm(null)}
        onConfirm={async () => { if (!confirm || confirm.type !== 'delete-notebook') return; await apiDel(`/api/notebooks/${confirm.nb.id}`); setConfirm(null); if (notebookFilter === confirm.nb.id) setNotebookFilter(null); loadAll(); loadNotes(); toastMsg('Đã xóa notebook'); }} />
      <ConfirmDialog open={confirm?.type === 'disable-2fa'} title="Tắt 2FA?"
        body="Tắt 2FA sẽ xóa secret và recovery codes, đăng xuất tất cả thiết bị và xóa bản sao trên thiết bị này. Hãy hủy để xuất JSON trước. Bạn sẽ phải đăng nhập lại."
        confirmLabel="Tắt 2FA" danger
        onCancel={() => setConfirm(null)}
        onConfirm={async () => { setConfirm(null); setSecErr(''); try { if (!(await flushPendingSave())) return; const r = await apiPost('/api/2fa/disable', disableForm); if (r.loggedOut) { await clearDeviceSession(); setSecurityOpen(false); toastMsg('Đã tắt 2FA, hãy đăng nhập lại.'); } } catch (err: any) { setSecErr(err.message); } }} />
      <ConfirmDialog open={confirm?.type === 'logout-all'} title="Đăng xuất tất cả thiết bị?"
        body="Tất cả phiên sẽ bị thu hồi. Bản sao trên thiết bị này sẽ bị xóa, nháp chờ gửi vẫn được giữ. Hãy hủy để xuất JSON trước."
        confirmLabel="Đăng xuất tất cả" danger
        onCancel={() => setConfirm(null)}
        onConfirm={async () => { setConfirm(null); try { if (!(await flushPendingSave())) return; await apiPost('/api/logout-all', {}); await clearDeviceSession(); setSecurityOpen(false); } catch (err: any) { setSecErr(err.message); } }} />

      <Modal open={!!renameNb} onClose={() => setRenameNb(null)} title="Đổi tên notebook">
        <input className={inputCls} value={renameNb?.title ?? ''} onChange={e => renameNb && setRenameNb({ ...renameNb, title: e.target.value })}
          onKeyDown={async e => { if (e.key === 'Enter' && renameNb) { await apiPut(`/api/notebooks/${renameNb.nb.id}`, { title: renameNb.title.trim() || renameNb.nb.title }); setRenameNb(null); loadAll(); } }} autoFocus />
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" className="min-h-[40px] px-4 rounded-[10px] bg-hover text-sm font-medium" onClick={() => setRenameNb(null)}>Hủy</button>
          <button type="button" className="min-h-[40px] px-4 rounded-[10px] bg-accent text-white text-sm font-medium" onClick={async () => { if (!renameNb) return; await apiPut(`/api/notebooks/${renameNb.nb.id}`, { title: renameNb.title.trim() || renameNb.nb.title }); setRenameNb(null); loadAll(); toastMsg('Đã đổi tên notebook'); }}>Lưu</button>
        </div>
      </Modal>

      <Toast msg={toast.msg} kind={toast.kind} />
    </div>
  );
}

// One row of the "Move to" destination picker: the note itself plus its
// children (indented). The moved page and its own descendants are disabled
// — moving there would create a cycle (the server rejects it too).
function MoveDestRow({ note, depth, treeNotes, moveTarget, onPick }: {
  note: TreeNote; depth: number; treeNotes: TreeNote[]; moveTarget: TreeNote | null;
  onPick: (parentId: number) => void;
}) {
  const isSelfOrDescendant = (() => {
    if (!moveTarget) return false;
    if (note.id === moveTarget.id) return true;
    let cur = note.parent_note_id;
    const seen = new Set<number>();
    while (cur !== null && !seen.has(cur)) {
      if (cur === moveTarget.id) return true;
      seen.add(cur);
      cur = treeNotes.find(t => t.id === cur)?.parent_note_id ?? null;
    }
    return false;
  })();
  const kids = treeNotes.filter(t => t.parent_note_id === note.id).sort((a, b) => (a.sort_order - b.sort_order) || (a.id - b.id));
  return (
    <div>
      <button type="button" disabled={isSelfOrDescendant}
        className="w-full text-left px-2.5 py-2 rounded-lg text-sm hover:bg-hover disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ paddingLeft: 10 + depth * 16 }}
        onClick={() => onPick(note.id)}>
        {isSelfOrDescendant ? '— ' : '▸ '}{note.title}
      </button>
      {kids.map(k => <MoveDestRow key={k.id} note={k} depth={depth + 1} treeNotes={treeNotes} moveTarget={moveTarget} onPick={onPick} />)}
    </div>
  );
}
