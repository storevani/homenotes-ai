export const themes = [
  { id: 'system', name: 'Theo hệ thống' },
  { id: 'light', name: 'Sáng' },
  { id: 'dark', name: 'Tối' },
] as const;
export const accents = [
  { id: 'blue', name: 'Xanh dương', color: '#2456d6' },
  { id: 'green', name: 'Xanh lá', color: '#17704a' },
  { id: 'orange', name: 'Cam đất', color: '#ad4313' },
  { id: 'plum', name: 'Mận', color: '#8b3a78' },
] as const;

export type ThemeId = (typeof themes)[number]['id'];
export type AccentId = (typeof accents)[number]['id'];
type Appearance = { theme: ThemeId; accent: AccentId };

// Themes from before the minimal redesign map to the closest accent.
const legacy: Record<string, AccentId> = { ocean: 'blue', adventure: 'blue', sunset: 'orange', 'anime-girl': 'plum' };

export function readAppearance(theme: string | null, accent: string | null): Appearance {
  return {
    theme: themes.find(item => item.id === theme)?.id ?? (theme && theme in legacy ? 'light' : 'system'),
    accent: accents.find(item => item.id === accent)?.id ?? legacy[theme ?? ''] ?? 'blue',
  };
}
