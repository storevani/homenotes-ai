export type MarkdownTask = {
  line: number;
  checked: boolean;
  text: string;
};

const TASK_LINE = /^\s*(?:[-+*]|\d+[.)])\s+\[([ xX])\]\s+(.+?)\s*$/;

export function parseMarkdownTasks(content: string): MarkdownTask[] {
  const tasks: MarkdownTask[] = [];
  const lines = String(content || '').split(/\r?\n/);
  let fence: string | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;

    const match = line.match(TASK_LINE);
    if (!match) continue;
    tasks.push({ line: index + 1, checked: match[1].toLowerCase() === 'x', text: match[2].trim() });
  }

  return tasks;
}
