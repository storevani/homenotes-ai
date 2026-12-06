export const themes = [
  { id: 'system', name: 'Theo hệ thống', description: 'Tự đổi sáng và tối', group: 'Cơ bản', colors: ['#f6f4ef', '#f0eee7', '#246b57'] },
  { id: 'light', name: 'Lá trà', description: 'Giấy ấm, xanh lá', group: 'Cơ bản', colors: ['#f6f4ef', '#f0eee7', '#246b57'] },
  { id: 'dark', name: 'Đêm yên tĩnh', description: 'Tối dịu mắt', group: 'Cơ bản', colors: ['#131d1a', '#1b2823', '#317552'] },
  { id: 'ocean', name: 'Đại dương', description: 'Xanh biển trong lành', group: 'Sắc màu', colors: ['#f1f7fa', '#e7f1f5', '#12688a'] },
  { id: 'sunset', name: 'Hoàng hôn', description: 'Cam đất, giấy kem', group: 'Sắc màu', colors: ['#fff7f0', '#f8eee5', '#a34e36'] },
  { id: 'adventure', name: 'Hải trình anime', description: 'Biển xanh và con thuyền phiêu lưu', group: 'Truyện tranh', colors: ['#fff8ea', '#e8f2f3', '#126684'], art: '/themes/adventure.svg' },
  { id: 'anime-girl', name: 'Cô gái anime', description: 'Hồng san hô và bầu trời sao', group: 'Truyện tranh', colors: ['#fff6f5', '#fcebef', '#a94367'], art: '/themes/anime-girl.svg' },
] as const;

export type ThemeId = (typeof themes)[number]['id'];

export function isThemeId(value: string | null): value is ThemeId {
  return themes.some(theme => theme.id === value);
}
