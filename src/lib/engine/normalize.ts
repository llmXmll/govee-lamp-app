/**
 * Makes any program-like input safe to render (pure): fills defaults, clamps numbers, drops
 * unknown effects / unparseable colors, and reports every change as a warning. Never throws.
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import { notImplemented } from '../notImplemented';
import type { ParamValues, ProgramSpec } from './program';

export function normalizeProgram(_input: unknown): { program: ProgramSpec; warnings: string[] } {
  return notImplemented('normalizeProgram');
}

/** { [param.key]: param.default } for every param of the program. */
export function defaultParamValues(_program: ProgramSpec): ParamValues {
  return notImplemented('defaultParamValues');
}
