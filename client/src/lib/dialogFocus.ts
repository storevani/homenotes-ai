import { useLayoutEffect, useRef, type RefObject } from 'react';

const stack: HTMLElement[] = [];
const topDialog = () => [...stack].reverse().find(el => el.isConnected);
export function isDialogActive(): boolean { return !!topDialog(); }
const selector = 'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]';
export function focusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(el =>
    el.tabIndex >= 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
}
function inPortalMenu(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('[role="menu"]');
}
export function attachDialogFocus(root: HTMLElement, onClose: () => void, closable: () => boolean, opener: HTMLElement | null): () => void {
  stack.push(root);
  const focusFirst = () => (focusable(root)[0] || root).focus({ preventScroll: true });
  if (!root.contains(document.activeElement)) focusFirst();
  const keydown = (e: KeyboardEvent) => {
    if (topDialog() !== root || inPortalMenu(e.target)) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (closable()) onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = focusable(root);
    if (!items.length) { e.preventDefault(); root.focus(); return; }
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index < 0 || (e.shiftKey && index === 0) || (!e.shiftKey && index === items.length - 1)) {
      e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus();
    }
  };
  const focusin = (e: FocusEvent) => {
    if (topDialog() === root && e.target instanceof Node && !root.contains(e.target) && !inPortalMenu(e.target)) focusFirst();
  };
  window.addEventListener('keydown', keydown, true);
  document.addEventListener('focusin', focusin, true);
  return () => {
    const wasTop = stack[stack.length - 1] === root;
    const index = stack.lastIndexOf(root);
    if (index >= 0) stack.splice(index, 1);
    window.removeEventListener('keydown', keydown, true);
    document.removeEventListener('focusin', focusin, true);
    if (!wasTop) return;
    const next = topDialog();
    if (opener?.isConnected && !root.contains(opener) && (!next || next.contains(opener))) opener.focus({ preventScroll: true });
    else if (next && !next.contains(document.activeElement)) (focusable(next)[0] || next).focus({ preventScroll: true });
  };
}
export function useDialogFocus(open: boolean, root: RefObject<HTMLElement | null>, onClose: () => void, closable = true) {
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const closableRef = useRef(closable); closableRef.current = closable;
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  // Capture before React commits autofocus on the new dialog.
  if (open && !wasOpen.current) opener.current = typeof document !== 'undefined' ? document.activeElement as HTMLElement : null;
  wasOpen.current = open;
  useLayoutEffect(() => {
    if (!open || !root.current) return;
    return attachDialogFocus(root.current, () => closeRef.current(), () => closableRef.current, opener.current);
  }, [open, root]);
}
