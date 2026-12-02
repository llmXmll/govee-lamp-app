/**
 * Shares a program as JSON: the iOS share sheet, or the clipboard where there is none (web).
 * Never throws (a dismissed sheet is not an error).
 */
import * as Clipboard from 'expo-clipboard';
import { Platform, Share } from 'react-native';

import type { LightProgram, ProgramSpec } from '@/lib/engine/program';

/** The editable part of a program (what Edit JSON shows and what a share carries). */
export function specOf(program: LightProgram): ProgramSpec {
  const { id: _id, version: _v, createdBy: _c, createdAt: _ca, updatedAt: _u, ...spec } = program;
  return spec;
}

export async function shareProgram(program: LightProgram): Promise<'shared' | 'copied'> {
  const json = JSON.stringify(specOf(program), null, 2);
  if (Platform.OS !== 'web') {
    try {
      await Share.share({ message: json, title: program.name });
      return 'shared';
    } catch {
      // fall through to the clipboard
    }
  }
  await Clipboard.setStringAsync(json);
  return 'copied';
}
