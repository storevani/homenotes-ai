export type ScrollLocation = { line: number; edge?: 'top' | 'bottom' };
export type ScrollPort = {
  element: HTMLElement;
  read: () => ScrollLocation;
  write: (location: ScrollLocation) => void;
  observe?: (refresh: () => void) => () => void;
};
export type Point = { line: number; y: number };
export function interpolate(points: Point[], value: number, input: 'line' | 'y'): number {
  const output = input === 'line' ? 'y' : 'line';
  if (!points.length) return 0;
  if (value <= points[0][input]) return points[0][output];
  let lo = 0, hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid][input] <= value) lo = mid; else hi = mid;
  }
  const a = points[lo], b = points[hi];
  if (value >= b[input] || b[input] <= a[input]) return b[output];
  return a[output] + (b[output] - a[output]) * (value - a[input]) / (b[input] - a[input]);
}
export function scrollEdge(element: HTMLElement): 'top' | 'bottom' | undefined {
  if (element.scrollTop <= 1) return 'top';
  if (element.scrollTop >= element.scrollHeight - element.clientHeight - 1) return 'bottom';
}
export function writeEdge(element: HTMLElement, location: ScrollLocation): boolean {
  if (!location.edge) return false;
  element.scrollTop = location.edge === 'top' ? 0 : Math.max(0, element.scrollHeight - element.clientHeight);
  return true;
}
export function previewScrollPort(element: HTMLElement, lines: () => number): ScrollPort {
  let points: Point[] | null = null;
  const measure = () => {
    if (points) return points;
    const top = element.getBoundingClientRect().top;
    const end = Math.max(1, lines()) + 1;
    const result: Point[] = [{ line: 1, y: 0 }];
    element.querySelectorAll<HTMLElement>('.hn-source-anchor[data-hn-source-line]').forEach(marker => {
      const line = Number(marker.dataset.hnSourceLine);
      const y = marker.getBoundingClientRect().top - top + element.scrollTop;
      const previous = result[result.length - 1];
      if (Number.isInteger(line) && line > previous.line && line < end && y >= previous.y &&
          marker.getClientRects().length > 0) result.push({ line, y });
    });
    result.push({ line: end, y: Math.max(result[result.length - 1].y, element.scrollHeight) });
    points = result;
    return result;
  };
  return {
    element,
    read: () => ({ line: interpolate(measure(), element.scrollTop, 'y'), edge: scrollEdge(element) }),
    write: location => { if (!writeEdge(element, location)) element.scrollTop = interpolate(measure(), location.line, 'line'); },
    observe: refresh => {
      const invalidate = () => { points = null; refresh(); };
      const content = element.querySelector('.hn-preview') || element;
      const resize = new ResizeObserver(invalidate);
      resize.observe(element); resize.observe(content);
      const mutations = new MutationObserver(invalidate);
      mutations.observe(content, { childList: true, subtree: true, attributes: true });
      element.addEventListener('load', invalidate, true);
      element.addEventListener('error', invalidate, true);
      return () => { resize.disconnect(); mutations.disconnect(); element.removeEventListener('load', invalidate, true); element.removeEventListener('error', invalidate, true); points = null; };
    },
  };
}
type Frame = { request: (cb: FrameRequestCallback) => number; cancel: (id: number) => void };
// Coalesce into a frame; suppress the exact position caused by a sync write
// rather than using a time-based lockout on legitimate input.
export function connectScrollSync(editor: ScrollPort, preview: ScrollPort, frame: Frame = {
  request: cb => requestAnimationFrame(cb), cancel: id => cancelAnimationFrame(id),
}): () => void {
  const ports = [editor, preview] as const;
  const priorAnchoring = ports.map(p => p.element.style.overflowAnchor);
  ports.forEach(p => { p.element.style.overflowAnchor = 'none'; });
  let driver: 0 | 1 = 0;
  let pending: number | null = null;
  let disposed = false;
  const expected: (number | null)[] = [null, null];
  const schedule = () => {
    if (disposed || pending !== null) return;
    pending = frame.request(() => {
      pending = null;
      if (disposed) return;
      const other = (1 - driver) as 0 | 1;
      const from = ports[driver], to = ports[other];
      if (from.element.scrollHeight - from.element.clientHeight <= 1) return;
      const before = to.element.scrollTop;
      to.write(from.read());
      const after = to.element.scrollTop;
      if (Math.abs(after - before) > 0.5 || expected[other] !== null) expected[other] = after;
    });
  };
  const teardown = ports.map((port, index) => {
    const side = index as 0 | 1;
    const intent = () => { expected[side] = null; driver = side; };
    const onScroll = () => {
      const target = expected[side];
      if (target !== null) {
        const clamped = Math.min(target, Math.max(0, port.element.scrollHeight - port.element.clientHeight));
        if (Math.abs(port.element.scrollTop - clamped) <= 1) { expected[side] = clamped; return; }
      }
      expected[side] = null; driver = side; schedule();
    };
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    events.forEach(event => port.element.addEventListener(event, intent, { passive: true }));
    port.element.addEventListener('scroll', onScroll, { passive: true });
    const stopObserve = port.observe?.(schedule);
    return () => {
      events.forEach(event => port.element.removeEventListener(event, intent));
      port.element.removeEventListener('scroll', onScroll);
      stopObserve?.();
    };
  });
  schedule();
  return () => {
    disposed = true;
    if (pending !== null) frame.cancel(pending);
    teardown.forEach(stop => stop());
    ports.forEach((p, i) => { p.element.style.overflowAnchor = priorAnchoring[i]; });
  };
}
