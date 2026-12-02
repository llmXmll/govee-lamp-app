/**
 * Normalizer warnings waiting for the screen that will show them: Edit JSON on a built-in saves a
 * user copy and navigates to it, so the warnings are stashed under the copy's id and taken once by
 * the new screen.
 */
const pending = new Map<string, string[]>();

export function stashWarnings(id: string, warnings: string[]): void {
  if (warnings.length > 0) pending.set(id, warnings);
  else pending.delete(id);
}

/** The warnings stashed for `id` (then forgotten), or []. */
export function takeWarnings(id: string): string[] {
  const warnings = pending.get(id) ?? [];
  pending.delete(id);
  return warnings;
}
