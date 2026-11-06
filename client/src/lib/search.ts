export type SearchMatch = { from: number; to: number };

export function searchCandidates(query: string): string[] {
  const full = query.trim();
  const tokens = full.match(/[\p{L}\p{N}_]+/gu) || [];
  return [...new Set([full, ...tokens].filter(Boolean))];
}

export function findSearchMatch(text: string, query: string): SearchMatch | null {
  const haystack = text.toLocaleLowerCase('vi-VN');
  for (const candidate of searchCandidates(query)) {
    const index = haystack.indexOf(candidate.toLocaleLowerCase('vi-VN'));
    if (index >= 0) return { from: index, to: index + candidate.length };
  }
  return null;
}
