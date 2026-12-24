import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { accents, themes, type AccentId, type ThemeId } from '../lib/themes';
import { Modal, SegmentedControl } from './ui';

const tabs = [['look', 'Giao diện'], ['sync', 'Đồng bộ'], ['data', 'Dữ liệu'], ['account', 'Tài khoản']] as const;

const rowClass = 'w-full flex items-center gap-3 min-h-[56px] py-2.5 border-b border-line last:border-0 text-left cursor-pointer hover:text-accentink';
function RowText({ title, hint }: { title: string; hint: string }) {
  return <><span className="flex-1 min-w-0"><span className="block text-sm font-semibold">{title}</span><span className="block text-[13px] text-muted">{hint}</span></span><ChevronRight size={16} className="shrink-0 text-muted" /></>;
}
function Row({ title, hint, onClick }: { title: string; hint: string; onClick: () => void }) {
  return <button type="button" aria-label={title} className={rowClass} onClick={onClick}><RowText title={title} hint={hint} /></button>;
}
function FileRow({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <label className={`${rowClass} focus-within:text-accentink`}><RowText title={title} hint={hint} />{children}</label>;
}

export default function SettingsModal({ close, username, theme, setTheme, accent, setAccent, go, joplin, offline, install, importBusy, onImport, onImportFolder }: {
  close: () => void; username: string; theme: ThemeId; setTheme: (t: ThemeId) => void; accent: AccentId; setAccent: (a: AccentId) => void;
  go: Record<'joplin' | 'offline' | 'device' | 'templates' | 'backup' | 'ai' | 'security' | 'install' | 'logout', () => void>;
  joplin: boolean; offline: boolean; install: boolean; importBusy: boolean; onImport: (f: File) => void; onImportFolder: (files: FileList) => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('look');
  const open = (name: keyof typeof go) => () => { close(); go[name](); };
  return <Modal open title="Cài đặt" onClose={close} wide>
    <div className="sm:flex sm:gap-6 sm:min-h-[340px]">
      <div role="tablist" aria-label="Nhóm cài đặt" className="flex sm:flex-col gap-0.5 sm:w-36 shrink-0 max-sm:mb-3 overflow-x-auto scrollbar-none">
        {tabs.map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`hn-row !w-auto whitespace-nowrap ${tab === id ? 'is-active' : ''}`}>{name}</button>)}
      </div>
      <div role="tabpanel" aria-label={tabs.find(item => item[0] === tab)![1]} className="flex-1 min-w-0">
        {tab === 'look' && <div className="space-y-6 text-sm">
          <div><p className="mb-2 font-semibold">Nền</p><SegmentedControl value={theme} onChange={setTheme} ariaLabel="Nền" touch options={themes.map(item => ({ value: item.id, label: item.name }))} /></div>
          <div><p className="mb-2 font-semibold">Màu nhấn</p><div className="flex flex-wrap gap-2">
            {accents.map(item => <button key={item.id} type="button" aria-pressed={accent === item.id} onClick={() => setAccent(item.id)}
              className={`min-h-[44px] pl-2.5 pr-3.5 inline-flex items-center gap-2 rounded-[10px] border-2 ${accent === item.id ? 'border-accent' : 'border-line hover:border-linestrong'}`}>
              <span className="w-5 h-5 rounded-full" style={{ background: item.color }} />{item.name}</button>)}
          </div></div>
        </div>}
        {tab === 'sync' && <>
          {joplin && <Row title="Đồng bộ Joplin" hint="Kết nối, đồng bộ ngay, xử lý xung đột" onClick={open('joplin')} />}
          <Row title="Bản sao trên thiết bị" hint="Đọc và khôi phục ghi chú khi mất mạng" onClick={open('device')} />
          {offline && <Row title="Ghi chú ngoại tuyến" hint="Ghi chú tạo khi mất mạng, đang chờ gửi" onClick={open('offline')} />}
        </>}
        {tab === 'data' && <>
          <FileRow title="Nhập tệp Markdown" hint="Một tệp .md hoặc .txt"><input type="file" accept=".md,.txt" className="sr-only" onChange={e => { const f = e.target.files?.[0]; if (f) { close(); onImport(f); } }} /></FileRow>
          <FileRow title={importBusy ? 'Đang nhập thư mục…' : 'Nhập thư mục Joplin'} hint="Giữ cây thư mục thành sổ; chỉ nhập tệp .md">
            <input type="file" accept=".md,text/markdown" multiple disabled={importBusy} className="sr-only" {...({ webkitdirectory: '', directory: '' } as any)}
              onChange={e => { if (e.target.files?.length) { onImportFolder(e.target.files); close(); } }} /></FileRow>
          <a href="/api/export/zip" className={rowClass}><RowText title="Xuất Markdown" hint="Tất cả ghi chú, nén ZIP" /></a>
          <a href="/api/export/all" className={rowClass}><RowText title="Xuất JSON" hint="Tất cả ghi chú kèm thông tin" /></a>
          <Row title="Sao lưu và khôi phục" hint="Bản sao lưu mã hóa, lịch tự động" onClick={open('backup')} />
          <Row title="Mẫu ghi chú" hint="Tạo ghi chú từ mẫu, quản lý mẫu" onClick={open('templates')} />
          <Row title="Trợ lý AI" hint="Tóm tắt, viết lại, hỏi trên ghi chú" onClick={open('ai')} />
        </>}
        {tab === 'account' && <>
          <p className="pb-2 text-sm text-muted">Đang đăng nhập: <b className="text-ink">{username}</b></p>
          <Row title="Bảo mật và 2FA" hint="Xác thực hai lớp, mật khẩu, thiết bị đang đăng nhập" onClick={open('security')} />
          {install && <Row title="Cài HomeNotes" hint="Thêm vào màn hình chính như một ứng dụng" onClick={open('install')} />}
          <Row title="Đăng xuất" hint="Xóa phiên trên thiết bị này" onClick={open('logout')} />
        </>}
      </div>
    </div>
  </Modal>;
}
