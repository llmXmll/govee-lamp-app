/**
 * Test helper: the golden vectors of docs/research/test_vectors.json by name.
 *
 * Every entry has `name`, `description`, `hex` (lowercase, contiguous) and `base64`
 * (standard alphabet, `=` padded). Lookups throw on an unknown name so a typo in a
 * test fails loudly instead of comparing against `undefined`.
 */
import vectors from '../../../docs/research/test_vectors.json';

export interface Vector {
  name: string;
  description: string;
  hex: string;
  base64: string;
}

export const ALL_VECTORS: readonly Vector[] = vectors;

const byName = new Map<string, Vector>(ALL_VECTORS.map((v) => [v.name, v]));

export function vec(name: string): Vector {
  const v = byName.get(name);
  if (!v) throw new Error(`unknown test vector: ${name}`);
  return v;
}

export function vecHex(name: string): string {
  return vec(name).hex;
}

export function vecBase64(name: string): string {
  return vec(name).base64;
}

/** Bytes of a vector, parsed from its hex (independent of the module under test). */
export function vecBytes(name: string): Uint8Array {
  const hex = vecHex(name);
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
