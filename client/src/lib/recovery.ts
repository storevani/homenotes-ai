import type { LocalDraftBackup } from './offline';
type Content = Pick<LocalDraftBackup, 'title' | 'content' | 'tags'>;
export function sameRecoveryContent(a: Content, b: Content): boolean {
  return a.title === b.title && a.content === b.content && a.tags === b.tags;
}
export function recoveryMatches(reviewed: LocalDraftBackup, latest: LocalDraftBackup | null): latest is LocalDraftBackup {
  return !!latest && reviewed.savedAt === latest.savedAt && sameRecoveryContent(reviewed, latest);
}
export function canRestoreRecovery(reviewed: LocalDraftBackup, latest: LocalDraftBackup | null, current: Content, dirty: boolean): boolean {
  return recoveryMatches(reviewed, latest) && (!dirty || sameRecoveryContent(reviewed, current));
}
