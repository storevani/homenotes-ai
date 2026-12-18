import { useEffect, useRef, useState } from 'react';
import { api, apiGet, setCsrf } from '../lib/api';
import { deviceError, recordAcknowledgement, sameOwner, type DeviceOwner } from '../lib/deviceCopy';
import { acknowledgeCreation, enqueue, pending, type Creation } from '../lib/deviceVault';
import { getOfflineUser } from '../lib/offline';
import { inputCls, Modal } from './ui';

export default function OfflineInbox({user,open,close,show,online,refresh}: {
  user:DeviceOwner & {syncScope:string}; open:boolean; online:boolean;
  close:()=>void; show:()=>void; refresh:()=>void;
}) {
  const [items,setItems] = useState<Creation[]>([]);
  const [title,setTitle] = useState('');
  const [content,setContent] = useState('');
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);
  const [revision,setRevision] = useState(0);
  const latest = useRef(refresh);
  latest.current = refresh;
  const scope = user.syncScope;
  useEffect(() => {
    let live = true;
    let busy = false;
    async function check() {
      if (busy || !live || !sameOwner(user,getOfflineUser())) return;
      busy = true;
      try {
        const queue = await pending(scope);
        if (!live) return;
        setItems(queue);
        if (!online || !queue.length) return;
        const session = await apiGet('/api/me');
        if (!live || !sameOwner(user,session.user) || !session.user.offlineCreate) return;
        setCsrf(session.csrfToken);
        for (const item of queue) {
          if (!live || !sameOwner(user,getOfflineUser())) return;
          const result = await api('/api/sync/create',{method:'POST',body:JSON.stringify(item),signal:AbortSignal.timeout(30000)});
          if (!live || result?.scope !== scope || result.token !== item.token || !Number.isSafeInteger(result.note?.id)) return;
          await recordAcknowledgement(user,result.note,true);
          await acknowledgeCreation(scope,item.token);
          if (!live) return;
          setItems(previous => previous.filter(saved => saved.token !== item.token));
          setError('');
          latest.current();
        }
      } catch (reason) { if (live) setError(deviceError(reason)); }
      finally { busy = false; }
    }
    void check();
    const timer = window.setInterval(check,30000);
    return () => { live = false; clearInterval(timer); };
  },[user,scope,online,revision]);
  async function save() {
    if (saving || !content.trim() && !title.trim()) return;
    setSaving(true);
    try {
      await enqueue(scope,title.trim() || 'Ghi chú ngoại tuyến',content);
      setTitle(''); setContent(''); setError(''); setRevision(value => value+1);
    } catch (reason) { setError('Chưa lưu. ' + deviceError(reason)); }
    finally { setSaving(false); }
  }
  return <>
    {items.length > 0 && !open && <button className="bg-surface text-accentink text-sm py-2" onClick={show}>{items.length} ghi chú trên máy chờ gửi</button>}
    <Modal open={open} onClose={close} title="Ghi chú ngoại tuyến">
      <p className="mb-3 text-sm text-muted">Bấm lưu để giữ bản mã hóa trên thiết bị. Khi kết nối lại, ghi chú sẽ vào mục Tất cả. Không xóa dữ liệu trình duyệt trước khi gửi xong.</p>
      <input className={inputCls} aria-label="Tiêu đề ngoại tuyến" placeholder="Tiêu đề" maxLength={200} disabled={saving} value={title} onChange={event => setTitle(event.target.value)} />
      <textarea className={inputCls + ' mt-2 min-h-32'} aria-label="Nội dung ngoại tuyến" placeholder="Viết ghi chú…" maxLength={500000} disabled={saving} value={content} onChange={event => setContent(event.target.value)} />
      <button className="min-h-[44px] font-medium text-accentink disabled:opacity-50" disabled={saving || (!title.trim() && !content.trim())} onClick={save}>Lưu trên thiết bị</button>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {items.map(item => <details key={item.token} className="py-2 border-t border-line break-words"><summary>Chờ gửi · {item.title}</summary><pre className="whitespace-pre-wrap">{item.content}</pre></details>)}
    </Modal>
  </>;
}
