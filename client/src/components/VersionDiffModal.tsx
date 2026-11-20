import { useMemo, useState } from 'react';
import type { NoteVersion } from '../lib/types';
import { fmtDateTime } from '../lib/types';
import { diffLines } from '../lib/diff';
import { Modal, PrimaryButton, GhostButton } from './ui';

export default function VersionDiffModal({ version, currentTitle, currentContent, onClose, onRestore }: {
  version: NoteVersion | null; currentTitle: string; currentContent: string; onClose: () => void; onRestore: (id: number) => Promise<boolean>;
}) {
  const [restoring, setRestoring] = useState(false);
  const lines = useMemo(() => version ? diffLines(version.content, currentContent) : [], [version, currentContent]);
  return <Modal open={!!version} onClose={onClose} title={version ? `So sánh với ${fmtDateTime(version.created_at)}` : ''} wide>
    {version && <>
      <div className="grid sm:grid-cols-2 gap-3 text-sm mb-4"><div className="rounded-[10px] bg-dangersoft px-3 py-2"><span className="text-xs text-muted block">Phiên bản cũ</span>{version.title}</div><div className="rounded-[10px] bg-successsoft px-3 py-2"><span className="text-xs text-muted block">Hiện tại</span>{currentTitle}</div></div>
      <div className="max-h-[52dvh] overflow-auto rounded-[10px] border border-line bg-bg font-mono text-xs leading-6">
        {lines.map((line, index) => <div key={index} className={`px-3 whitespace-pre-wrap break-words ${line.kind === 'add' ? 'bg-successsoft text-success' : line.kind === 'remove' ? 'bg-dangersoft text-danger' : 'text-muted'}`}><span className="inline-block w-5 select-none opacity-70">{line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '}</span>{line.text || ' '}</div>)}
      </div>
      <div className="flex justify-end gap-2 mt-4"><GhostButton onClick={onClose}>Đóng</GhostButton><PrimaryButton disabled={restoring} onClick={() => {
        if (restoring) return;
        setRestoring(true);
        void onRestore(version.id).finally(() => setRestoring(false));
      }}>{restoring ? 'Đang khôi phục…' : 'Khôi phục phiên bản này'}</PrimaryButton></div>
    </>}
  </Modal>;
}
