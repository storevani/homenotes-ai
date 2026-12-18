import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { cacheKey } from './lib/deviceVault';
import { unlockCache } from './lib/offline';
import './index.css';

// Minimal error boundary: a render bug must never leave a blank page.
// Shows a recovery screen with a reload button instead.
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('HomeNotes render error:', error);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'system-ui, sans-serif', background: '#FAFAFC', color: '#18181B' }}>
          <div style={{ maxWidth: 420, textAlign: 'center' }}>
            <h1 style={{ fontSize: 18, fontWeight: 600 }}>Đã xảy ra lỗi hiển thị</h1>
            <p style={{ fontSize: 14, color: '#71717A', marginTop: 8 }}>Ứng dụng gặp lỗi không mong muốn và đã dừng lại an toàn. Dữ liệu của bạn vẫn nằm trong cơ sở dữ liệu trên server.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{ marginTop: 16, minHeight: 44, padding: '0 20px', borderRadius: 10, border: 'none', background: '#52749A', color: '#fff', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
            >
              Tải lại ứng dụng
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

async function boot() {
  let warning = '';
  try {
    if (!unlockCache(await cacheKey())) warning = 'Một số dữ liệu cũ chưa được mã hóa. Kiểm tra dung lượng rồi tải lại.';
  } catch {
    warning = 'Không mở được kho mã hóa. Không sửa ngoại tuyến. Kiểm tra HTTPS và quyền lưu dữ liệu rồi tải lại.';
  }
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      {warning && <div role="alert" className="fixed bottom-0 inset-x-0 z-[100] bg-surface text-danger px-4 py-2 text-sm">{warning}</div>}
      <ErrorBoundary><App /></ErrorBoundary>
    </React.StrictMode>,
  );
}
void boot();

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(error => {
      console.error('HomeNotes service worker registration failed:', error);
    });
  });
}
