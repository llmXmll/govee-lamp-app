/**
 * Whether a saved action (a favourite, a panel button) can still run: the programs it names must
 * exist. A persisted favourite naming a program that a later build removed (`builtin-campfire`)
 * renders disabled, never crashes. Pure: no React Native imports.
 */
import type { Action } from './actions';

/** The program ids `action` names (sequence steps included) for which `exists` is false, each once. */
export function missingProgramIds(action: Action, exists: (id: string) => boolean): string[] {
  const steps = action.kind === 'sequence' ? action.steps : [action];
  const missing: string[] = [];
  for (const step of steps) {
    if (step.kind === 'runProgram' && !exists(step.programId) && !missing.includes(step.programId)) missing.push(step.programId);
  }
  return missing;
}
