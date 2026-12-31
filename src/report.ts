/** One bad file must not stop the other sources, but it must not vanish silently either. */
export function reportSkipped(path: string, error: unknown): void {
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return
  console.warn(`agents-dir: skipped ${path}: ${error instanceof Error ? error.message : String(error)}`)
}
