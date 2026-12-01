/**
 * Built-in light programs shown on Home and in the Library. Ids are prefixed "builtin-".
 *
 * CONTRACT STUB: the plan task that owns this file fills the list (test-first).
 */
import { notImplemented } from '../notImplemented';
import type { LightProgram } from './program';

export const BUILTIN_PROGRAMS: LightProgram[] = [];

export function findBuiltin(id: string): LightProgram | undefined {
  return notImplemented(`findBuiltin(${id})`);
}
