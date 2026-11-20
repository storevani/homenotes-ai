// MenuPopover: dropdown menu rendered in a portal to document.body.
//
// Why a portal (v0.8.1): the v0.8 menus were `absolute` inside the
// scrollable sidebar (`overflow-y-auto`). That made them (a) clipped by the
// scroll container, (b) at the mercy of ancestor stacking contexts, and
// (c) invisible-background-looking during the 200ms opacity fade-in
// (`anim-fade-in` starts at opacity 0, so a screenshot — or a glance —
// right after opening showed the sidebar text bleeding through the menu).
// A fixed portal menu with a solid bg-surface + border + shadow is always
// opaque from the first frame: its entrance animation only translates
// (see `.anim-menu-in`), it never touches opacity.
//
// Behaviour: closes on outside click (transparent backdrop), Escape,
// window resize, or a scroll that actually moves the anchor (so the menu
// never floats detached from its trigger). Flips above the anchor when
// there is not enough room below, clamps to the viewport, and scrolls
// internally when taller than the viewport.
import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

type MenuPopoverProps = {
  open: boolean;
  /** Element the menu anchors to (e.g. the trigger button or its wrapper). */
  anchorEl: HTMLElement | null;
  onClose: () => void;
  /** 'left': left edge aligns with anchor left. 'right': right edge aligns with anchor right. */
  align?: 'left' | 'right';
  /** Fixed width in px. Default: the anchor's width. */
  width?: number;
  label?: string;
  children: ReactNode;
};

const GAP = 4;
const MARGIN = 8;

export default function MenuPopover({ open, anchorEl, onClose, align = 'left', width, label, children }: MenuPopoverProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const anchorRectRef = useRef<DOMRect | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; w: number; maxH: number } | null>(null);

  // Measure + position before first paint so the menu never flashes at a
  // wrong place (and never flashes transparent — it has a solid background
  // from frame one).
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorEl;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const rect = anchor.getBoundingClientRect();
    anchorRectRef.current = rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // A menu must never be a sliver: when no explicit width is given, the
    // anchor's width is only a fallback — a narrow anchor (e.g. the 44px
    // wrapper of the "New" button row in a collapsed 68px sidebar) used to
    // produce a ~44px-wide menu with text wrapped syllable by syllable.
    // Enforce a readable minimum; the viewport cap below still applies.
    let w = width ?? Math.max(rect.width, 200);
    if (w > vw - MARGIN * 2) w = vw - MARGIN * 2;
    let left = align === 'right' ? rect.right - w : rect.left;
    left = Math.min(Math.max(left, MARGIN), Math.max(MARGIN, vw - w - MARGIN));
    const availBelow = vh - MARGIN - (rect.bottom + GAP);
    const availAbove = rect.top - GAP - MARGIN;
    const h = menu.offsetHeight;
    let top = rect.bottom + GAP;
    let maxH = availBelow;
    if (h > availBelow && availAbove > availBelow) {
      // Flip above the anchor when there is more room there.
      top = rect.top - GAP - h;
      maxH = availAbove;
      if (top < MARGIN) { top = MARGIN; maxH = availAbove - (MARGIN - top); }
    }
    if (h > maxH) maxH = Math.max(maxH, 120);
    setPos({ top: Math.max(top, MARGIN), left, w, maxH });
  }, [open, anchorEl, align, width]);

  // Close on Escape / resize, and on a scroll that actually moves the
  // anchor. (A plain "close on any scroll" is wrong: the scroll that brings
  // the trigger into view can be delivered after the menu mounts, which
  // would close the menu the instant it opened.)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const menu = menuRef.current;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
      if (!menu || !menu.contains(document.activeElement) || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const items = Array.from(menu.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [role="menuitem"][tabindex]'))
        .filter(item => item.getClientRects().length > 0);
      if (!items.length) return;
      e.preventDefault(); e.stopPropagation();
      const i = items.indexOf(document.activeElement as HTMLElement);
      const n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
        (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[n].focus();
    };
    const onResize = () => onClose();
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      const anchor = anchorEl;
      if (!anchor || !anchor.isConnected) { onClose(); return; }
      const prev = anchorRectRef.current;
      if (!prev) return;
      const r = anchor.getBoundingClientRect();
      if (Math.abs(r.top - prev.top) > 2 || Math.abs(r.left - prev.left) > 2) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, onClose, anchorEl]);

  // Keyboard users: move focus into the menu on open; on close, return
  // focus to the anchor only if focus is still inside the menu (so a modal
  // opened from a menu item keeps its focus).
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const first = menu?.querySelector<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])');
    first?.focus();
    return () => {
      if (menu && menu.contains(document.activeElement)) {
        const trigger = anchorEl?.matches('button, a[href], [tabindex]') ? anchorEl : anchorEl?.querySelector<HTMLElement>('button, a[href], [tabindex]');
        trigger?.focus();
      }
    };
  }, [open, anchorEl]);

  if (!open) return null;
  return createPortal(
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} onContextMenu={e => { e.preventDefault(); onClose(); }} aria-hidden="true" />
      <div
        ref={menuRef}
        role="menu"
        aria-label={label ?? 'Menu'}
        className="fixed z-50 rounded-[12px] border border-line bg-surface shadow-[var(--hn-shadow)] p-1 anim-menu-in overflow-y-auto"
        style={{
          top: pos ? pos.top : -10000,
          left: pos ? pos.left : 0,
          width: pos ? pos.w : (width ?? 220),
          maxHeight: pos ? pos.maxH : undefined,
          visibility: pos ? 'visible' : 'hidden',
        }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}
