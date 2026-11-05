// Shared GitHub Alert (Callout) metadata — single source of truth for the
// Markdown Preview renderer (client/src/lib/markdown.ts) and the Block
// Editor node (client/src/lib/blockEditor.ts). Icons are Lucide-style
// stroke icons (no emoji); labels follow GitHub's English alert names.

export type CalloutType = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';

type IconEl = [string, Record<string, string | number>];

export const CALLOUT_META: Record<CalloutType, { label: string; color: string; icon: IconEl[] }> = {
  NOTE: {
    label: 'Note',
    color: '#2563EB',
    icon: [
      ['circle', { cx: 12, cy: 12, r: 10 }],
      ['path', { d: 'M12 16v-4' }],
      ['path', { d: 'M12 8h.01' }],
    ],
  },
  TIP: {
    label: 'Tip',
    color: '#16A34A',
    icon: [
      ['path', { d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5' }],
      ['path', { d: 'M9 18h6' }],
      ['path', { d: 'M10 22h4' }],
    ],
  },
  IMPORTANT: {
    label: 'Important',
    color: '#7C3AED',
    icon: [
      ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }],
      ['path', { d: 'M12 8v4' }],
      ['path', { d: 'M12 16h.01' }],
    ],
  },
  WARNING: {
    label: 'Warning',
    color: '#D97706',
    icon: [
      ['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z' }],
      ['path', { d: 'M12 9v4' }],
      ['path', { d: 'M12 17h.01' }],
    ],
  },
  CAUTION: {
    label: 'Caution',
    color: '#DC2626',
    icon: [
      ['path', { d: 'M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86L7.86 2z' }],
      ['path', { d: 'M12 8v4' }],
      ['path', { d: 'M12 16h.01' }],
    ],
  },
};

export const CALLOUT_TYPES = Object.keys(CALLOUT_META) as CalloutType[];

export function isCalloutType(v: string): v is CalloutType {
  return (CALLOUT_TYPES as string[]).includes(v);
}

// Inline SVG string for the Markdown Preview (injected as raw HTML, then
// sanitized by DOMPurify — svg/path/circle are in its default allowlist).
export function calloutIconSvg(type: CalloutType, size = 14): string {
  const els = CALLOUT_META[type].icon
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ');
      return `<${tag} ${a}/>`;
    })
    .join('');
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${els}</svg>`;
}

// ProseMirror DOM spec for the same icon (Block Editor callout header).
export function calloutIconDom(type: CalloutType): any[] {
  return [
    'svg',
    {
      viewBox: '0 0 24 24', width: 14, height: 14, fill: 'none', stroke: 'currentColor',
      'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
    },
    ...CALLOUT_META[type].icon,
  ];
}
