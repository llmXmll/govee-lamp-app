/**
 * Built-in scene catalog for the H8076 (scenes the lamp can play by itself).
 *
 * Initial entries come from Galorhallen/govee-local-api data/model_scenes.json (scene set c7c91e18,
 * which that library maps to H8076). The protocol phase extends this list with every scene that can
 * be verified for the H8076 (see docs/research/PROTOCOL.md and docs/research/h8076_scenes.json).
 */
import type { SceneRef } from './types';

export interface SceneInfo extends SceneRef {
  name: string;
  emoji?: string;
  category?: 'calm' | 'party' | 'nature' | 'white' | 'other';
}

export const SCENE_CATALOG: SceneInfo[] = [
  { code: 2, name: 'Night Light', emoji: '🌙', category: 'calm' },
  { code: 22, name: 'Rainbow', emoji: '🌈', category: 'party' },
  { code: 35, name: 'Ripple', emoji: '💧', category: 'nature' },
  { code: 36, name: 'Stacking', emoji: '🧱', category: 'party' },
  { code: 38, name: 'Bouncing Ball', emoji: '🏀', category: 'party' },
  { code: 40, name: 'Bubble', emoji: '🫧', category: 'calm' },
  { code: 41, name: 'Fireworks', emoji: '🎆', category: 'party' },
  { code: 50, name: 'Meteor', emoji: '☄️', category: 'nature' },
  { code: 99, name: 'White Light', emoji: '💡', category: 'white' },
];

export function findScene(code: number): SceneInfo | undefined {
  return SCENE_CATALOG.find((s) => s.code === code);
}
