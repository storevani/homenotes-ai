import { useMemo, useRef, useState } from 'react';
import type { LocalDraftBackup } from '../lib/offline';
import { diffLines } from '../lib/diff';
import { Modal, PrimaryButton } from './ui';

export default function DraftRecoveryModal({ backup, original, originalLabel, online, onClose, onRestore, onDiscard, onCopy }: {
  backup: LocalDraftBackup; original: { title: string; tags: string; content: string; savedAt: string };
  originalLabel: string; online: boolean; onClose: () => void;
  onRestore: () => boolean; onDiscard: () => boolean; onCopy: () => Promise<boolean>;
}) {
  const changes = useMemo(() => diffLines(original.content, backup.content), [original.content, backup.content]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const copy = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { if (await onCopy()) onClose(); }
    finally { busyRef.current = false; setBusy(false); }
  };
  return <Modal open onClose={() => { if (!busyRef.current) onClose(); }} closable={!busy} title="So sánh bản nháp" wide>
    <p className="text-sm text-muted mb-3">Bản nháp vẫn được giữ trên thiết bị cho đến khi bạn lưu thành công hoặc chủ động bỏ bản sao. Nội dung trên máy chủ có thể đã thay đổi sau lần tải gần nhất.</p>
    <div className="grid sm:grid-cols-2 gap-2 text-sm mb-3">
      <section className="min-w-0 rounded-lg border border-line p-3"><p className="font-medium text-muted text-xs">{originalLabel}</p>
        <p className="font-medium break-words">{original.title}</p><p className="text-xs text-muted break-words">Tags: {original.tags || '—'}</p>
        <p className="text-xs text-muted">Cập nhật {original.savedAt}</p></section>
      <section className="min-w-0 rounded-lg border border-warning/50 bg-warningsoft p-3"><p className="font-medium text-xs">Bản nháp trên thiết bị</p>
        <p className="font-medium break-words">{backup.title}</p><p className="text-xs break-words">Tags: {backup.tags || '—'}</p>
        <p className="text-xs">Lưu {new Date(backup.savedAt).toLocaleString('vi-VN')}</p></section>
    </div>
    <p className="text-xs text-muted mb-1">− Bản đã mở · + Bản nháp</p>
    <div className="max-h-[38dvh] overflow-auto rounded-lg border border-line bg-bg font-mono text-xs leading-6" aria-label="Khác biệt nội dung">
      {changes.map((line, i) => <div key={i} className={'px-2 whitespace-pre-wrap break-words ' + (line.kind === 'remove' ? 'bg-dangersoft text-danger' : line.kind === 'add' ? 'bg-successsoft text-success' : 'text-muted')}>
        <span aria-hidden="true" className="inline-block w-5">{line.kind === 'remove' ? '−' : line.kind === 'add' ? '+' : ' '}</span>{line.text || ' '}
      </div>)}
    </div>
    <div className="flex flex-wrap justify-end gap-2 mt-4">
      <button type="button" disabled={busy} className="min-h-[40px] px-3 rounded-lg bg-hover text-sm disabled:opacity-50" onClick={onClose}>Để sau</button>
      <button type="button" disabled={busy} className="min-h-[40px] px-3 rounded-lg border border-line text-danger text-sm disabled:opacity-50" onClick={() => { if (onDiscard()) onClose(); }}>Bỏ bản sao cục bộ</button>
      <button type="button" disabled={busy || !online} className="min-h-[40px] px-3 rounded-lg border border-line text-sm disabled:opacity-50" onClick={() => void copy()}>{busy ? 'Đang tạo…' : 'Tạo ghi chú bản sao'}</button>
      <PrimaryButton disabled={busy} onClick={() => { if (onRestore()) onClose(); }}>Khôi phục nháp</PrimaryButton>
    </div>
  </Modal>;
}
