// An intentionally small contract: never acknowledge capture success if the
// current note could not first be saved, and never swallow a failed API write.
export async function submitQuickCaptureSafely(
  flushPendingSave: () => Promise<boolean>,
  createNote: () => Promise<void>,
): Promise<boolean> {
  if (!(await flushPendingSave())) return false;
  await createNote();
  return true;
}
