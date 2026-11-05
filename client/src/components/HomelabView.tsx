// Homelab overview (Phase E).
//
// The UI NEVER invents metrics: a server with no collected data shows
// "Chưa thu thập" and a failed collection shows the error. Cached metrics
// show their age ("thu thập 5 phút trước"). Collection is read-only SSH
// (see server/src/homelab.ts) and is only triggered by an explicit button.
import { useEffect, useState } from 'react';
import {
  Server, Plus, RefreshCw, Pencil, Trash2, AlertTriangle, CheckCircle2, XCircle,
  Clock, Cpu, MemoryStick, HardDrive, Container, ClipboardList, StickyNote,
} from 'lucide-react';
import { apiGet, apiPost, apiPut, apiDel } from '../lib/api';
import { fmtRelative, fmtFileSize } from '../lib/types';
import { Modal, PrimaryButton, GhostButton, Field, inputCls, EmptyState } from './ui';

interface HLStatus { collected: boolean; ok: boolean | null; metrics: any | null; error: string | null; collectedAt: string | null }
interface HLServerRec { id: number; name: string; role: string; host: string; port: number; ssh_user: string; identity_file: string | null; proxy_command: string | null; services: string; notes: string; status: HLStatus }
interface HLIncident { id: number; server_id: number | null; server_name?: string | null; title: string; description: string; status: string; occurred_at: string; resolved_at: string | null }
interface HLChecklist { id: number; server_id: number | null; title: string; items: { id: number; label: string; done: boolean }[] }

const ROLES: { value: string; label: string }[] = [
  { value: 'server', label: 'Server' }, { value: 'docker', label: 'Docker host' }, { value: 'proxy', label: 'Proxy / Edge' },
  { value: 'camera', label: 'Camera (Frigate)' }, { value: 'router', label: 'Router' }, { value: 'other', label: 'Khác' },
];
const emptyServerForm = { name: '', role: 'server', host: '', port: '22', sshUser: 'muse-agent', identityFile: '', proxyCommand: '', services: '', notes: '' };

export default function HomelabView({ toast }: { toast: (m: string, kind?: 'ok' | 'err') => void }) {
  const [servers, setServers] = useState<HLServerRec[]>([]);
  const [openIncidents, setOpenIncidents] = useState(0);
  const [incidents, setIncidents] = useState<HLIncident[]>([]);
  const [checklists, setChecklists] = useState<HLChecklist[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [collecting, setCollecting] = useState<number | null>(null);
  const [serverForm, setServerForm] = useState<{ id?: number } & typeof emptyServerForm | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<HLServerRec | null>(null);
  const [newIncident, setNewIncident] = useState({ title: '', serverId: '', description: '' });
  const [newChecklist, setNewChecklist] = useState({ title: '', serverId: '', items: '' });

  async function load() {
    try {
      const [ov, inc, cl] = await Promise.all([apiGet('/api/homelab/overview'), apiGet('/api/homelab/incidents'), apiGet('/api/homelab/checklists')]);
      setServers(ov.servers); setOpenIncidents(ov.openIncidents); setIncidents(inc); setChecklists(cl); setErr('');
    } catch (e: any) { setErr(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function collect(id: number) {
    setCollecting(id);
    try {
      const r = await apiPost(`/api/homelab/servers/${id}/collect`, {});
      if (!r.ok) toast(`Không lấy được số liệu: ${r.error || 'lỗi không rõ'}`, 'err');
      else toast('Đã thu thập số liệu mới');
      await load();
    } catch (e: any) { toast('Thu thập thất bại: ' + e.message, 'err'); }
    finally { setCollecting(null); }
  }
  async function collectAll() {
    for (const s of servers) { try { await apiPost(`/api/homelab/servers/${s.id}/collect`, {}); } catch {} }
    toast('Đã thu thập tất cả server'); await load();
  }
  async function saveServer() {
    if (!serverForm) return;
    try {
      const body = { ...serverForm, port: Number(serverForm.port) || 22 };
      if (serverForm.id) await apiPut(`/api/homelab/servers/${serverForm.id}`, body);
      else await apiPost('/api/homelab/servers', body);
      setServerForm(null); toast('Đã lưu server'); await load();
    } catch (e: any) { toast('Không lưu được server: ' + e.message, 'err'); }
  }
  async function deleteServer() {
    if (!confirmDelete) return;
    try { await apiDel(`/api/homelab/servers/${confirmDelete.id}`); setConfirmDelete(null); toast('Đã xóa server'); await load(); }
    catch (e: any) { toast('Không xóa được: ' + e.message, 'err'); }
  }
  async function addIncident() {
    if (!newIncident.title.trim()) { toast('Nhập tiêu đề sự cố', 'err'); return; }
    try {
      await apiPost('/api/homelab/incidents', { title: newIncident.title.trim(), serverId: newIncident.serverId ? Number(newIncident.serverId) : null, description: newIncident.description });
      setNewIncident({ title: '', serverId: '', description: '' }); toast('Đã ghi sự cố'); await load();
    } catch (e: any) { toast('Không ghi được sự cố: ' + e.message, 'err'); }
  }
  async function toggleIncident(i: HLIncident) {
    try { await apiPut(`/api/homelab/incidents/${i.id}`, { status: i.status === 'open' ? 'resolved' : 'open' }); await load(); }
    catch (e: any) { toast(e.message, 'err'); }
  }
  async function addChecklist() {
    if (!newChecklist.title.trim()) { toast('Nhập tên checklist', 'err'); return; }
    try {
      await apiPost('/api/homelab/checklists', { title: newChecklist.title.trim(), serverId: newChecklist.serverId ? Number(newChecklist.serverId) : null, items: newChecklist.items.split('\n').map(s => s.trim()).filter(Boolean) });
      setNewChecklist({ title: '', serverId: '', items: '' }); toast('Đã tạo checklist'); await load();
    } catch (e: any) { toast('Không tạo được checklist: ' + e.message, 'err'); }
  }
  async function toggleItem(item: { id: number; done: boolean }) {
    try { await apiPut(`/api/homelab/checklist-items/${item.id}`, { done: !item.done }); await load(); }
    catch (e: any) { toast(e.message, 'err'); }
  }

  if (loading) return <main className="flex-1 overflow-y-auto p-5"><p className="text-sm text-muted">Đang tải Homelab…</p></main>;

  return (
    <main className="flex-1 overflow-y-auto bg-bg min-w-0">
      <div className="max-w-[980px] mx-auto px-4 sm:px-6 py-5 space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2"><Server size={20} className="text-accent" /> Homelab</h1>
          <span className="text-xs text-muted">{servers.length} server · {openIncidents} sự cố đang mở</span>
          <span className="ml-auto flex gap-2">
            <GhostButton onClick={() => void collectAll()}>Thu thập tất cả</GhostButton>
            <PrimaryButton onClick={() => setServerForm({ ...emptyServerForm })}>+ Thêm server</PrimaryButton>
          </span>
        </div>
        {err && <p className="text-sm text-danger">{err}</p>}
        <p className="text-sm text-muted leading-relaxed">
          Số liệu chỉ đọc qua SSH (uptime, RAM, disk, docker ps, service). Số liệu chưa thu thập hoặc thu thập lỗi
          sẽ hiển thị rõ là chưa có — ứng dụng không tự bịa số liệu.
        </p>

        {servers.length === 0 && (
          <EmptyState icon={<Server size={22} />} title="Chưa có server nào"
            body="Thêm server đầu tiên (vd codex222) với tài khoản SSH chỉ đọc để theo dõi trạng thái."
            action={<PrimaryButton onClick={() => setServerForm({ ...emptyServerForm })}>+ Thêm server</PrimaryButton>} />
        )}
        <div className="grid gap-3 md:grid-cols-2">
          {servers.map(s => <ServerCard key={s.id} s={s} collecting={collecting === s.id} onCollect={() => void collect(s.id)}
            onEdit={() => setServerForm({ id: s.id, name: s.name, role: s.role, host: s.host, port: String(s.port), sshUser: s.ssh_user, identityFile: s.identity_file || '', proxyCommand: s.proxy_command || '', services: s.services, notes: s.notes })}
            onDelete={() => setConfirmDelete(s)} />)}
        </div>

        <section>
          <h2 className="text-base font-semibold flex items-center gap-2 mb-2"><AlertTriangle size={16} className="text-warning" /> Nhật ký sự cố</h2>
          <div className="rounded-[12px] border border-line bg-surface p-3 space-y-2">
            <div className="flex flex-col sm:flex-row gap-2">
              <input value={newIncident.title} onChange={e => setNewIncident({ ...newIncident, title: e.target.value })} placeholder="Tiêu đề sự cố… (vd: Frigate mất kết nối camera)" className={`${inputCls} flex-1`} />
              <select value={newIncident.serverId} onChange={e => setNewIncident({ ...newIncident, serverId: e.target.value })} className={`${inputCls} sm:w-44`}>
                <option value="">Không gắn server</option>
                {servers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <PrimaryButton onClick={() => void addIncident()}>Ghi sự cố</PrimaryButton>
            </div>
            <input value={newIncident.description} onChange={e => setNewIncident({ ...newIncident, description: e.target.value })} placeholder="Mô tả (tùy chọn)…" className={inputCls} />
            {incidents.length === 0 && <p className="text-sm text-muted py-1">Chưa có sự cố nào được ghi.</p>}
            {incidents.map(i => (
              <div key={i.id} className="flex items-start gap-2 rounded-[10px] border border-line px-3 py-2.5">
                {i.status === 'open' ? <XCircle size={16} className="text-danger shrink-0 mt-0.5" /> : <CheckCircle2 size={16} className="text-success shrink-0 mt-0.5" />}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{i.title}</p>
                  <p className="text-xs text-muted">{i.server_name || 'Không gắn server'} · {fmtRelative(i.occurred_at)}{i.description ? ` — ${i.description}` : ''}</p>
                </div>
                <button type="button" onClick={() => void toggleIncident(i)} className="text-xs font-medium text-accentink hover:underline shrink-0 min-h-[32px] px-2">
                  {i.status === 'open' ? 'Đánh dấu đã xử lý' : 'Mở lại'}
                </button>
                <button type="button" aria-label="Xóa sự cố" onClick={async () => { await apiDel(`/api/homelab/incidents/${i.id}`); await load(); }}
                  className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-dangersoft hover:text-danger shrink-0"><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="text-base font-semibold flex items-center gap-2 mb-2"><ClipboardList size={16} className="text-accent" /> Checklist bảo trì</h2>
          <div className="rounded-[12px] border border-line bg-surface p-3 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input value={newChecklist.title} onChange={e => setNewChecklist({ ...newChecklist, title: e.target.value })} placeholder="Tên checklist… (vd: Bảo trì tháng)" className={`${inputCls} flex-1`} />
              <select value={newChecklist.serverId} onChange={e => setNewChecklist({ ...newChecklist, serverId: e.target.value })} className={`${inputCls} sm:w-44`}>
                <option value="">Chung (không gắn server)</option>
                {servers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <textarea value={newChecklist.items} onChange={e => setNewChecklist({ ...newChecklist, items: e.target.value })} rows={2} placeholder="Mỗi dòng là một việc cần làm…" className={`${inputCls} resize-y`} />
            <div><PrimaryButton onClick={() => void addChecklist()}>Tạo checklist</PrimaryButton></div>
            {checklists.length === 0 && <p className="text-sm text-muted">Chưa có checklist nào.</p>}
            {checklists.map(cl => (
              <div key={cl.id} className="rounded-[10px] border border-line p-3">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium flex-1">{cl.title}</p>
                  <span className="text-xs text-muted">{cl.items.filter(i => i.done).length}/{cl.items.length} xong</span>
                  <button type="button" aria-label="Xóa checklist" onClick={async () => { await apiDel(`/api/homelab/checklists/${cl.id}`); await load(); }}
                    className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-dangersoft hover:text-danger"><Trash2 size={15} /></button>
                </div>
                {cl.items.map(it => (
                  <label key={it.id} className="flex items-center gap-2 py-1.5 text-sm cursor-pointer">
                    <input type="checkbox" checked={it.done} onChange={() => void toggleItem(it)} className="w-4 h-4 accent-[var(--hn-accent)]" />
                    <span className={it.done ? 'line-through text-muted' : ''}>{it.label}</span>
                  </label>
                ))}
                <AddItemRow checklistId={cl.id} onDone={() => void load()} />
              </div>
            ))}
          </div>
        </section>

        <p className="text-xs text-muted leading-relaxed pb-4">
          Proxmox/K3s: chưa có collector riêng trong phase này — nếu server có Proxmox/K3s, số liệu container/VM của chúng
          chỉ hiển thị khi `docker ps` hoặc service check lấy được; còn lại hiển thị “không lấy được số liệu”.
          Traefik/CrowdSec: theo dõi qua mục Services của server proxy210 (vd services “traefik,crowdsec”) — trạng thái lấy bằng `systemctl is-active` hoặc `docker ps` qua SSH.
        </p>
      </div>

      <Modal open={!!serverForm} onClose={() => setServerForm(null)} title={serverForm?.id ? 'Sửa server' : 'Thêm server'}>
        {serverForm && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tên"><input value={serverForm.name} onChange={e => setServerForm({ ...serverForm, name: e.target.value })} className={inputCls} placeholder="codex222" /></Field>
              <Field label="Vai trò">
                <select value={serverForm.role} onChange={e => setServerForm({ ...serverForm, role: e.target.value })} className={inputCls}>
                  {ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Host (IP / Tailnet)"><input value={serverForm.host} onChange={e => setServerForm({ ...serverForm, host: e.target.value })} className={inputCls} placeholder="100.66.10.33" /></Field>
              <Field label="Port SSH"><input value={serverForm.port} onChange={e => setServerForm({ ...serverForm, port: e.target.value })} className={inputCls} inputMode="numeric" /></Field>
              <Field label="SSH user"><input value={serverForm.sshUser} onChange={e => setServerForm({ ...serverForm, sshUser: e.target.value })} className={inputCls} placeholder="muse-agent" /></Field>
            </div>
            <Field label="Identity file (đường dẫn trên máy chủ HomeNotes, tùy chọn)"><input value={serverForm.identityFile} onChange={e => setServerForm({ ...serverForm, identityFile: e.target.value })} className={inputCls} placeholder="/home/hatch/.ssh/id_ed25519" /></Field>
            <Field label="ProxyCommand (tùy chọn — vd cho Tailscale)"><input value={serverForm.proxyCommand} onChange={e => setServerForm({ ...serverForm, proxyCommand: e.target.value })} className={inputCls} placeholder="python3 /home/hatch/workspace/homelab/tailscale-connect-proxy.py %h %p" /></Field>
            <Field label="Services cần theo dõi (cách nhau bằng dấu phẩy)"><input value={serverForm.services} onChange={e => setServerForm({ ...serverForm, services: e.target.value })} className={inputCls} placeholder="traefik,crowdsec" /></Field>
            <Field label="Ghi chú riêng cho server"><textarea value={serverForm.notes} onChange={e => setServerForm({ ...serverForm, notes: e.target.value })} rows={2} className={`${inputCls} resize-y`} placeholder="vd: Dev server — Git, Node, Python. Không phải Docker host chính." /></Field>
            <p className="text-xs text-muted leading-relaxed">Collector chỉ chạy lệnh đọc (uptime, free, df, docker ps, systemctl is-active). Không dùng tài khoản root, không đặt private key vào container, không mount Docker socket. Nếu tài khoản SSH không có quyền docker thì mục Docker sẽ báo “không lấy được”.</p>
            <div className="flex justify-end gap-2">
              <GhostButton onClick={() => setServerForm(null)}>Hủy</GhostButton>
              <PrimaryButton onClick={() => void saveServer()}>Lưu server</PrimaryButton>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title="Xóa server?">
        <p className="text-sm text-muted">Server “{confirmDelete?.name}” và số liệu đã thu thập của nó sẽ bị xóa. Sự cố và checklist gắn với server này sẽ chuyển thành “không gắn server”.</p>
        <div className="flex justify-end gap-2 mt-4">
          <GhostButton onClick={() => setConfirmDelete(null)}>Hủy</GhostButton>
          <button type="button" onClick={() => void deleteServer()} className="min-h-[40px] px-4 rounded-[10px] bg-danger text-white text-sm font-medium">Xóa server</button>
        </div>
      </Modal>
    </main>
  );
}

function AddItemRow({ checklistId, onDone }: { checklistId: number; onDone: () => void }) {
  const [label, setLabel] = useState('');
  return (
    <div className="flex gap-2 pt-1">
      <input value={label} onChange={e => setLabel(e.target.value)} placeholder="Thêm việc…" className={`${inputCls} flex-1 !min-h-[36px]`} onKeyDown={async e => { if (e.key === 'Enter' && label.trim()) { await apiPost(`/api/homelab/checklists/${checklistId}/items`, { label: label.trim() }); setLabel(''); onDone(); } }} />
      <GhostButton onClick={async () => { if (!label.trim()) return; await apiPost(`/api/homelab/checklists/${checklistId}/items`, { label: label.trim() }); setLabel(''); onDone(); }}>Thêm</GhostButton>
    </div>
  );
}

function ServerCard({ s, collecting, onCollect, onEdit, onDelete }: {
  s: HLServerRec; collecting: boolean; onCollect: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const st = s.status;
  const m = st.metrics || {};
  const age = st.collectedAt ? fmtRelative(st.collectedAt) : null;
  return (
    <article className="rounded-[14px] border border-line bg-surface p-4 space-y-3">
      <div className="flex items-start gap-2">
        <span className="w-9 h-9 rounded-[10px] bg-accentsoft text-accentink inline-flex items-center justify-center shrink-0"><Server size={17} /></span>
        <div className="flex-1 min-w-0">
          <p className="font-semibold truncate">{s.name}</p>
          <p className="text-xs text-muted truncate">{ROLES.find(r => r.value === s.role)?.label || s.role} · {s.ssh_user}@{s.host}:{s.port}</p>
        </div>
        <span className="flex gap-0.5 shrink-0">
          <button type="button" title="Sửa server" aria-label="Sửa server" onClick={onEdit} className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-hover"><Pencil size={15} /></button>
          <button type="button" title="Xóa server" aria-label="Xóa server" onClick={onDelete} className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-muted hover:bg-dangersoft hover:text-danger"><Trash2 size={15} /></button>
        </span>
      </div>
      {s.notes && <p className="text-sm text-muted leading-relaxed flex items-start gap-1.5"><StickyNote size={14} className="shrink-0 mt-0.5" />{s.notes}</p>}
      {!st.collected && (
        <div className="rounded-[10px] bg-hover px-3 py-2.5 text-sm text-muted flex items-center gap-2"><Clock size={15} /> Chưa thu thập số liệu — bấm “Thu thập” để lấy số liệu thật.</div>
      )}
      {st.collected && !st.ok && (
        <div className="rounded-[10px] bg-dangersoft px-3 py-2.5 text-sm text-danger flex items-start gap-2"><XCircle size={15} className="shrink-0 mt-0.5" /><span>Không lấy được số liệu{st.error ? `: ${st.error}` : ''}. Kiểm tra SSH, host và quyền đọc của tài khoản.</span></div>
      )}
      {st.collected && st.ok && (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <Metric icon={<Clock size={14} />} label="Uptime" value={m.uptime || '—'} />
          <Metric icon={<Cpu size={14} />} label="Load" value={m.loadAvg || '—'} />
          <Metric icon={<MemoryStick size={14} />} label="RAM" value={m.memTotalMb !== undefined ? `${fmtFileSize((m.memUsedMb || 0) * 1024 * 1024)} / ${fmtFileSize(m.memTotalMb * 1024 * 1024)}${m.memPct !== undefined ? ` (${m.memPct}%)` : ''}` : '—'} />
          <Metric icon={<HardDrive size={14} />} label="Disk /" value={m.diskPct !== undefined ? `${m.diskPct}% đã dùng` : '—'} />
        </div>
      )}
      {st.collected && st.ok && (
        <div className="text-sm">
          <p className="text-xs font-medium text-muted mb-1 flex items-center gap-1.5"><Container size={13} /> Docker</p>
          {m.dockerAvailable === false && <p className="text-xs text-muted">Không lấy được (tài khoản SSH không có quyền Docker hoặc Docker chưa chạy).{m.dockerError ? ` ${m.dockerError}` : ''}</p>}
          {m.dockerAvailable === true && (!m.containers || m.containers.length === 0) && <p className="text-xs text-muted">Docker chạy nhưng không có container nào.</p>}
          {m.dockerAvailable === true && m.containers && m.containers.length > 0 && (
            <ul className="space-y-0.5 max-h-[120px] overflow-y-auto">
              {m.containers.map((c: any) => (
                <li key={c.name} className="flex items-center gap-2 text-xs"><span className="w-1.5 h-1.5 rounded-full bg-success shrink-0" /><span className="font-medium truncate">{c.name}</span><span className="text-muted truncate">{c.status}</span></li>
              ))}
            </ul>
          )}
        </div>
      )}
      {st.collected && st.ok && m.services && m.services.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {m.services.map((svc: any) => (
            <span key={svc.name} className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full ${svc.active ? 'bg-accentsoft/60 text-accentink' : 'bg-dangersoft text-danger'}`}>
              {svc.active ? <CheckCircle2 size={12} /> : <XCircle size={12} />}{svc.name} {svc.active ? 'đang chạy' : 'không chạy'}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 pt-1">
        <button type="button" onClick={onCollect} disabled={collecting}
          className="min-h-[36px] px-3 rounded-[10px] bg-hover text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50">
          <RefreshCw size={14} className={collecting ? 'animate-spin' : ''} />{collecting ? 'Đang thu thập…' : 'Thu thập'}
        </button>
        {age && <span className="text-xs text-muted">Thu thập {age}</span>}
        {st.collected && st.ok && age && <span className="text-xs text-muted">· số liệu có thể đã cũ sau 5 phút</span>}
      </div>
    </article>
  );
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-[10px] bg-bg border border-line px-3 py-2">
      <p className="text-xs text-muted flex items-center gap-1.5">{icon}{label}</p>
      <p className="font-medium truncate mt-0.5" title={value}>{value}</p>
    </div>
  );
}
