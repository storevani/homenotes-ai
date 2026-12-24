import { requireIsolatedTestTarget } from './test-isolation.mjs';
const BASE = await requireIsolatedTestTarget(process.env.BASE);
const USER = { username: 'feature-admin', password: 'FeaturePass123!' };
const BACKUP_PASSPHRASE = 'FeatureBackupPass123!';

let cookie = '';
let csrf = '';
let passed = 0;

function check(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  console.log('ok:', message);
}

async function req(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set('Cookie', cookie);
  if (csrf && options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(BASE + path, { ...options, headers, redirect: 'manual' });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.toString('utf8');
  let body = text;
  try { body = text ? JSON.parse(text) : null; } catch {}
  return { status: response.status, body, text, bytes, headers: response.headers };
}

async function login() {
  const response = await req('/api/login', { method: 'POST', body: JSON.stringify(USER) });
  check(response.status === 200 && response.body.csrfToken, 'login');
  csrf = response.body.csrfToken;
}

const health = await req('/api/health');
check(health.status === 200 && health.body.version === '1.0.0', 'health reports 1.0.0');

const setup = await req('/api/setup', { method: 'POST', body: JSON.stringify(USER) });
check(setup.status === 200, 'setup admin');
await login();

const me = await req('/api/me');
check(me.status === 200 && me.body.user.username === USER.username, 'authenticated session');
const sessions = await req('/api/sessions');
check(sessions.status === 200 && sessions.body.length === 1 && sessions.body[0].id, 'session list includes active session');

const notebookA = await req('/api/notebooks', { method: 'POST', body: JSON.stringify({ title: 'Infrastructure' }) });
check(notebookA.status === 201, 'create notebook');
const notebookB = await req('/api/notebooks', { method: 'POST', body: JSON.stringify({ title: 'Archive' }) });
check(notebookB.status === 201, 'create second notebook');
const renamedNotebook = await req(`/api/notebooks/${notebookB.body.id}`, { method: 'PUT', body: JSON.stringify({ title: 'Reference' }) });
check(renamedNotebook.status === 200 && renamedNotebook.body.title === 'Reference', 'rename notebook');

const parent = await req('/api/notes', { method: 'POST', body: JSON.stringify({
  notebook_id: notebookA.body.id,
  title: 'Docker Main',
  content: '# Docker Main\n\nProduction services',
  icon: 'server',
  tags: ['docker', 'production'],
  properties_json: { environment: 'prod' },
}) });
check(parent.status === 201 && parent.body.tags.includes('docker'), 'create tagged root note');

const child = await req('/api/notes', { method: 'POST', body: JSON.stringify({
  parent_note_id: parent.body.id,
  title: 'Deployment Runbook',
  content: `Links to [[${parent.body.title}]]`,
}) });
check(child.status === 201 && child.body.parent_note_id === parent.body.id && child.body.notebook_id === notebookA.body.id, 'create nested note and inherit notebook');

const unfiled = await req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Inbox note', content: 'No notebook yet' }) });
check(unfiled.status === 201 && unfiled.body.notebook_id === null, 'create unfiled note');
const unfiledList = await req('/api/notes?unfiled=1');
check(unfiledList.status === 200 && unfiledList.body.some((item) => item.id === unfiled.body.id) && !unfiledList.body.some((item) => item.id === parent.body.id), 'filter unfiled notes');

const ancestors = await req(`/api/notes/${child.body.id}/ancestors`);
check(ancestors.status === 200 && ancestors.body.map((item) => item.id).join(',') === `${parent.body.id},${child.body.id}`, 'nested note ancestors');
const tree = await req('/api/notes/tree');
check(tree.status === 200 && tree.body.some((item) => item.id === child.body.id && item.parent_note_id === parent.body.id), 'note tree includes nested page');
const backlinks = await req(`/api/notes/${parent.body.id}/backlinks`);
check(backlinks.status === 200 && backlinks.body.some((item) => item.id === child.body.id), 'wikilink backlink');

const updated = await req(`/api/notes/${parent.body.id}`, { method: 'PUT', body: JSON.stringify({
  title: 'Docker Main Updated',
  content: '# Docker Main\n\nProduction services updated',
  is_pinned: true,
  is_favorite: true,
  tags: ['docker', 'critical'],
  expected_revision: parent.body.revision,
}) });
check(updated.status === 200 && updated.body.revision === 2 && updated.body.is_pinned && updated.body.is_favorite, 'update note, flags and revision');
const stale = await req(`/api/notes/${parent.body.id}`, { method: 'PUT', body: JSON.stringify({ content: 'stale', expected_revision: 1 }) });
check(stale.status === 409 && stale.body.code === 'NOTE_CONFLICT', 'reject stale note update');

const taskNote = await req('/api/notes', { method: 'POST', body: JSON.stringify({
  title: 'Task source', notebook_id: notebookA.body.id,
  content: '- [ ] Deploy v0.9.0\n- [x] Audit backup\n```md\n- [ ] Ignore fenced example\n```',
}) });
const tasks = await req('/api/tasks');
check(tasks.status === 200 && tasks.body.some((item) => item.noteId === taskNote.body.id && item.line === 1 && item.text === 'Deploy v0.9.0' && item.checked === false), 'Task Center lists open Markdown task with source line');
check(tasks.body.some((item) => item.noteId === taskNote.body.id && item.line === 2 && item.checked === true), 'Task Center lists completed Markdown task');
check(!tasks.body.some((item) => item.noteId === taskNote.body.id && item.line === 4), 'Task Center ignores checklist examples in fenced code');

const versions = await req(`/api/notes/${parent.body.id}/versions`);
check(versions.status === 200 && versions.body.length === 1 && versions.body[0].title === 'Docker Main', 'version history records previous content');
const restoredVersion = await req(`/api/notes/${parent.body.id}/versions/${versions.body[0].id}/restore`, { method: 'POST', body: '{}' });
check(restoredVersion.status === 200 && restoredVersion.body.title === 'Docker Main' && restoredVersion.body.revision === 3, 'restore note version');

const search = await req('/api/notes?q=Production');
check(search.status === 200 && search.body.some((item) => item.id === parent.body.id), 'full-text search');
const prefixSearch = await req('/api/notes?q=Prod');
check(prefixSearch.status === 200 && prefixSearch.body.some((item) => item.id === parent.body.id && typeof item.search_snippet === 'string'), 'full-text search supports partial words and returns match context');
const punctuationSearch = await req('/api/notes?q=%2F%2F%2F');
check(punctuationSearch.status === 200 && Array.isArray(punctuationSearch.body), 'full-text search handles punctuation-only queries');
const tagFilter = await req('/api/notes?tag=critical');
check(tagFilter.status === 200 && tagFilter.body.some((item) => item.id === parent.body.id), 'tag filter');
const pinned = await req('/api/notes?filter=pinned');
check(pinned.status === 200 && pinned.body.some((item) => item.id === parent.body.id), 'pinned filter');
const favorites = await req('/api/notes?filter=favorites');
check(favorites.status === 200 && favorites.body.some((item) => item.id === parent.body.id), 'favorites filter');
const tags = await req('/api/tags');
check(tags.status === 200 && tags.body.some((item) => item.name === 'critical' && item.count === 1), 'tag aggregation');

const cycle = await req(`/api/notes/${parent.body.id}/move`, { method: 'POST', body: JSON.stringify({ parent_note_id: child.body.id }) });
check(cycle.status === 400, 'reject nested page cycle');
const moved = await req(`/api/notes/${parent.body.id}/move`, { method: 'POST', body: JSON.stringify({ notebook_id: notebookB.body.id }) });
check(moved.status === 200 && moved.body.notebook_id === notebookB.body.id, 'move note to notebook root');
const movedChild = await req(`/api/notes/${child.body.id}`);
check(movedChild.status === 200 && movedChild.body.notebook_id === notebookB.body.id, 'move keeps subtree notebook consistent');

const template = await req('/api/templates', { method: 'POST', body: JSON.stringify({ title: 'Daily Audit', icon: 'calendar', content: '# {{date}}\n\n- [ ] Review' }) });
check(template.status === 201, 'create template');
const fromTemplate = await req('/api/notes/from-template', { method: 'POST', body: JSON.stringify({ templateId: template.body.id, notebook_id: notebookA.body.id }) });
check(fromTemplate.status === 201 && /^# \d{4}-\d{2}-\d{2}/.test(fromTemplate.body.content), 'create note from template and fill date');
const deletedTemplate = await req(`/api/templates/${template.body.id}`, { method: 'DELETE', body: '{}' });
check(deletedTemplate.status === 200, 'delete template');

const attachmentForm = new FormData();
attachmentForm.append('file', new Blob(['attachment text'], { type: 'text/plain' }), 'runbook.txt');
const attachment = await req(`/api/notes/${parent.body.id}/attachments`, { method: 'POST', body: attachmentForm });
check(attachment.status === 201 && attachment.body.mime === 'text/plain', 'upload validated attachment');
const attachmentList = await req(`/api/notes/${parent.body.id}/attachments`);
check(attachmentList.status === 200 && attachmentList.body.some((item) => item.id === attachment.body.id), 'list attachments');
const attachmentDownload = await req(`/api/attachments/${attachment.body.id}/download`);
check(attachmentDownload.status === 200 && attachmentDownload.text === 'attachment text', 'download attachment');
const setCover = await req(`/api/notes/${parent.body.id}`, { method: 'PUT', body: JSON.stringify({ cover_attachment_id: attachment.body.id, expected_revision: restoredVersion.body.revision }) });
check(setCover.status === 200 && setCover.body.cover_attachment_id === attachment.body.id, 'set own attachment as cover');

const importForm = new FormData();
importForm.append('file', new Blob(['# Imported\n\nImported body'], { type: 'text/markdown' }), 'imported-note.md');
const imported = await req('/api/import', { method: 'POST', body: importForm });
check(imported.status === 201 && imported.body.title === 'imported-note', 'import Markdown note');

const folderImportForm = new FormData();
folderImportForm.append('files', new Blob(['# Inbox\n\nRoot note'], { type: 'text/markdown' }), 'Inbox.md');
folderImportForm.append('files', new Blob(['# Project Alpha\n\nCurrent project'], { type: 'text/markdown' }), 'Project Alpha.md');
folderImportForm.append('files', new Blob(['# Old\n\nArchived project'], { type: 'text/markdown' }), 'Old.md');
folderImportForm.append('paths', JSON.stringify([
  'Joplin Export/Inbox.md',
  'Joplin Export/Work/Project Alpha.md',
  'Joplin Export/Work/Archive/Old.md',
]));
const folderImported = await req('/api/import/folder', { method: 'POST', body: folderImportForm });
check(folderImported.status === 201 && folderImported.body.notesCreated === 3 && folderImported.body.notebooksCreated === 3, 'import Joplin Markdown folder tree');
const importedNotebooks = await req('/api/notebooks');
const importedRoot = importedNotebooks.body.find((item) => item.id === folderImported.body.rootNotebookId && item.title === 'Joplin Export');
const importedWork = importedNotebooks.body.find((item) => item.title === 'Work' && item.parent_id === importedRoot?.id);
const importedArchive = importedNotebooks.body.find((item) => item.title === 'Archive' && item.parent_id === importedWork?.id);
check(!!importedRoot && !!importedWork && !!importedArchive, 'folder import preserves nested notebook hierarchy');
const archiveNotes = await req(`/api/notes?notebook_id=${importedArchive.id}`);
check(archiveNotes.status === 200 && archiveNotes.body.some((item) => item.title === 'Old' && item.content.includes('Archived project')), 'folder import places notes in matching notebook');
const duplicateFolderForm = new FormData();
duplicateFolderForm.append('files', new Blob(['# Again'], { type: 'text/markdown' }), 'Again.md');
duplicateFolderForm.append('paths', JSON.stringify(['Joplin Export/Again.md']));
const duplicateFolderImport = await req('/api/import/folder', { method: 'POST', body: duplicateFolderForm });
check(duplicateFolderImport.status === 201 && duplicateFolderImport.body.rootTitle === 'Joplin Export (2)', 'folder import creates a unique root notebook');
const invalidFolderForm = new FormData();
invalidFolderForm.append('files', new Blob(['bad'], { type: 'text/markdown' }), 'bad.md');
invalidFolderForm.append('paths', JSON.stringify(['Joplin Export/../bad.md']));
const invalidFolderImport = await req('/api/import/folder', { method: 'POST', body: invalidFolderForm });
check(invalidFolderImport.status === 400, 'folder import rejects path traversal');

const noteExport = await req(`/api/notes/${imported.body.id}/export`);
check(noteExport.status === 200 && noteExport.text.includes('# imported-note') && noteExport.text.includes('Imported body'), 'export one note as Markdown');
const jsonExport = await req('/api/export/all');
check(jsonExport.status === 200 && jsonExport.body.version === '1.0.0' && jsonExport.body.notes.some((item) => item.id === imported.body.id), 'export all notes as JSON');
const zipExport = await req('/api/export/zip');
check(zipExport.status === 200 && zipExport.bytes.subarray(0, 2).toString('ascii') === 'PK', 'export notes and attachments as ZIP');

const aiConfig = await req('/api/ai/config', { method: 'POST', body: JSON.stringify({ provider: 'fake', ollamaBase: 'http://127.0.0.1:11434', openaiBase: 'https://api.openai.com/v1' }) });
check(aiConfig.status === 200 && aiConfig.body.provider === 'fake', 'configure fake AI provider');
const aiTest = await req('/api/ai/test', { method: 'POST', body: '{}' });
check(aiTest.status === 200 && aiTest.body.ok === true, 'test fake AI provider');
const aiRun = await req('/api/ai/run', { method: 'POST', body: JSON.stringify({ action: 'summarize', noteId: parent.body.id }) });
check(aiRun.status === 200 && aiRun.body.ok === true && aiRun.body.provider === 'fake', 'run AI note action');
const aiDraftRewrite = await req('/api/ai/run', { method: 'POST', body: JSON.stringify({ action: 'rewrite', noteId: parent.body.id, text: 'Draft chưa lưu từ editor' }) });
check(aiDraftRewrite.status === 200 && aiDraftRewrite.body.result === 'Draft chưa lưu từ editor', 'AI rewrite uses current editor draft');
const aiCompose = await req('/api/ai/run', { method: 'POST', body: JSON.stringify({ action: 'compose', noteId: parent.body.id, text: 'Tạo biểu mẫu bàn giao server' }) });
check(aiCompose.status === 200 && aiCompose.body.result.includes('Tạo biểu mẫu bàn giao server'), 'AI creates Markdown content from description');
const aiChat = await req('/api/ai/chat', { method: 'POST', body: JSON.stringify({ message: 'Docker Main có gì?', stream: false }) });
check(aiChat.status === 200 && aiChat.body.ok === true && aiChat.body.chatId, 'create AI RAG chat');
const chatDetail = await req(`/api/ai/chats/${aiChat.body.chatId}`);
check(chatDetail.status === 200 && chatDetail.body.messages.length === 2, 'persist AI chat messages');
const deleteChat = await req(`/api/ai/chats/${aiChat.body.chatId}`, { method: 'DELETE', body: '{}' });
check(deleteChat.status === 200, 'delete AI chat');

const trashed = await req(`/api/notes/${parent.body.id}/trash`, { method: 'POST', body: '{}' });
check(trashed.status === 200 && trashed.body.trashed === 2, 'trash nested note subtree');
const trashList = await req('/api/notes?filter=trash');
check(trashList.status === 200 && trashList.body.filter((item) => [parent.body.id, child.body.id].includes(item.id)).length === 2, 'trash lists subtree');
const restored = await req(`/api/notes/${parent.body.id}/restore`, { method: 'POST', body: '{}' });
check(restored.status === 200 && restored.body.restored === 2, 'restore nested note subtree');

// Restore just one branch while its parent and sibling remain in Trash.
const trashRoot = await req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Trash root', notebook_id: notebookA.body.id }) });
const makeChild = (parentId, title) => req('/api/notes', { method: 'POST', body: JSON.stringify({ parent_note_id: parentId, title }) });
const recovered = await makeChild(trashRoot.body.id, 'Recover me');
const nested = await makeChild(recovered.body.id, 'Keep my parent');
const sibling = await makeChild(trashRoot.body.id, 'Remove me');
const keptFile = new FormData();
keptFile.append('file', new Blob(['preserved bytes'], { type: 'text/plain' }), 'keep.txt');
const kept = await req(`/api/notes/${recovered.body.id}/attachments`, { method: 'POST', body: keptFile });
check(kept.status === 201, 'attach file to recoverable branch');
const trashBranch = await req(`/api/notes/${trashRoot.body.id}/trash`, { method: 'POST' });
check(trashBranch.body.trashed === 4, 'trash parent, both children and grandchild');
const restoreBranch = await req(`/api/notes/${recovered.body.id}/restore`, { method: 'POST' });
check(restoreBranch.body.restored === 2, 'restore selected branch only');
const recoveredTree = await req('/api/notes/tree');
check(recoveredTree.body.some(n => n.id === recovered.body.id && n.parent_note_id === null && n.notebook_id === notebookA.body.id), 'restored child is a root in the same notebook before purge');
check(recoveredTree.body.some(n => n.id === nested.body.id && n.parent_note_id === recovered.body.id), 'restore keeps live branch structure');
const purge = await req(`/api/notes/${trashRoot.body.id}`, { method: 'DELETE' });
check(purge.status === 200 && purge.body.deleted === 2, 'purge removes only parent and trashed sibling');
check((await req(`/api/notes/${sibling.body.id}`)).status === 404, 'trashed sibling removed');
check((await req(`/api/notes/${nested.body.id}`)).status === 200, 'restored grandchild survives purge');
const keptDownload = await req(`/api/attachments/${kept.body.id}/download`);
check(keptDownload.status === 200 && keptDownload.text === 'preserved bytes', 'restored attachment still downloads after purge');
const retrash = await req(`/api/notes/${nested.body.id}/trash`, { method: 'POST' });
check(retrash.body.trashed === 1, 'trash only grandchild');
await req(`/api/notes/${nested.body.id}/restore`, { method: 'POST' });
check((await req(`/api/notes/${nested.body.id}`)).body.parent_note_id === recovered.body.id, 'restoring under a live parent keeps the link');

const disposable = await req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Disposable' }) });
await req(`/api/notes/${disposable.body.id}/trash`, { method: 'POST', body: '{}' });
const permanent = await req(`/api/notes/${disposable.body.id}`, { method: 'DELETE', body: '{}' });
check(permanent.status === 200 && permanent.body.deleted === 1, 'permanently delete trashed note');
const missing = await req(`/api/notes/${disposable.body.id}`);
check(missing.status === 404, 'permanently deleted note is gone');

const makeTrash = async title => {
  const n = await req('/api/notes', { method: 'POST', body: JSON.stringify({ title }) });
  const form = new FormData(); form.append('file', new Blob(['trash bytes'], { type: 'text/plain' }), 'trash.txt');
  const file = await req(`/api/notes/${n.body.id}/attachments`, { method: 'POST', body: form });
  await req(`/api/notes/${n.body.id}/trash`, { method: 'POST' });
  return { id: n.body.id, file: file.body.id };
};
const emptied = await makeTrash('Empty me'), spared = await makeTrash('Restored in time'), late = await makeTrash('Trashed after confirm');
const trashIds = (await req('/api/trash')).body.map(n => n.id);
check(trashIds.includes(emptied.id) && trashIds.includes(late.id) && !trashIds.includes(nested.body.id), 'trash ids list only trashed notes');
await req(`/api/notes/${spared.id}/restore`, { method: 'POST' });
check((await req('/api/trash', { method: 'DELETE', body: '{}' })).status === 400, 'empty trash requires a confirmed list');
const emptyIds = trashIds.filter(id => id !== late.id);
const empty = await req('/api/trash', { method: 'DELETE', body: JSON.stringify({ ids: [...emptyIds, nested.body.id] }) });
check(empty.status === 200 && empty.body.deleted === emptyIds.length - 1, 'empty trash deletes only confirmed notes still in trash');
check((await req(`/api/notes/${emptied.id}`)).status === 404 && (await req(`/api/attachments/${emptied.file}/download`)).status === 404, 'emptied note and attachment are gone');
check((await req(`/api/notes/${spared.id}`)).status === 200 && (await req(`/api/notes/${nested.body.id}`)).status === 200, 'live notes survive emptying');
check((await req('/api/trash')).body.map(n => n.id).join() === String(late.id), 'note trashed after confirmation stays');
await req(`/api/notes/${late.id}`, { method: 'DELETE' });

const backup = await req('/api/backup/create', { method: 'POST', body: JSON.stringify({ passphrase: BACKUP_PASSPHRASE }) });
check(backup.status === 201 && backup.body.counts.notes >= 4, 'create encrypted backup');
const verifyBackup = await req(`/api/backup/${backup.body.id}/verify`, { method: 'POST', body: JSON.stringify({ passphrase: BACKUP_PASSPHRASE }) });
check(verifyBackup.status === 200 && verifyBackup.body.ok === true, 'verify encrypted backup');
const backupDownload = await req(`/api/backup/${backup.body.id}/download`);
check(backupDownload.status === 200 && backupDownload.bytes.subarray(0, 4).toString('ascii') === 'HNB1', 'download encrypted backup');

const postBackup = await req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Must disappear after restore' }) });
check(postBackup.status === 201, 'mutate data after backup');
const restoreBackup = await req('/api/backup/restore', { method: 'POST', body: JSON.stringify({ backupId: backup.body.id, passphrase: BACKUP_PASSPHRASE }) });
check(restoreBackup.status === 200 && restoreBackup.body.loggedOut === true, 'restore backup and revoke sessions');
csrf = '';
const revoked = await req('/api/me');
check(revoked.status === 401, 'restored backup invalidates current session');
cookie = '';
await login();
const restoredNotes = await req('/api/notes');
check(restoredNotes.status === 200 && !restoredNotes.body.some((item) => item.id === postBackup.body.id), 'restore rolls data back to backup snapshot');
const restoredParent = await req(`/api/notes/${parent.body.id}`);
check(restoredParent.status === 200 && restoredParent.body.cover_attachment_id === attachment.body.id, 'restore preserves attachment cover reference');
const restoredAttachment = await req(`/api/attachments/${attachment.body.id}/download`);
check(restoredAttachment.status === 200 && restoredAttachment.text === 'attachment text', 'restore preserves attachment file');

const logout = await req('/api/logout', { method: 'POST', body: '{}' });
check(logout.status === 200, 'logout');
const afterLogout = await req('/api/me');
check(afterLogout.status === 401, 'logout revokes session');

console.log(`FEATURE API PASS (${passed} checks)`);
