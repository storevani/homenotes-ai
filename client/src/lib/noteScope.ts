export type NoteScope = { noteId: number | null; epoch: number; selection: number };
export function sameNoteScope(a: NoteScope, b: NoteScope): boolean {
  return a.noteId === b.noteId && a.epoch === b.epoch && a.selection === b.selection;
}
