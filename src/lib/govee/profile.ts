/**
 * Capability profile of the Govee H8076 / H8076A floor lamp.
 *
 * Source: Govee Platform API v2 capability dump for SKU H8076
 * (disforw/goveelife tests/fixtures/device_responses/h8076_2025-10-16.json):
 * 15 segments (indexes 0-14), brightness 1-100, colour temperature 2000-9000 K,
 * music modes Energic=1, Rhythm=2, Bounce=3, Hopping=4, Strike=5, Vibrate=6.
 * See docs/research/PROTOCOL.md for the full, verified protocol notes.
 */
import type { LampProfile } from './types';

export const H8076_PROFILE: LampProfile = {
  sku: 'H8076',
  aliases: ['H8076A'],
  displayName: 'Govee Floor Lamp',
  segments: 15,
  segmentOrder: 'bottom-to-top',
  brightness: { min: 1, max: 100 },
  kelvin: { min: 2000, max: 9000 },
  musicModes: [
    { id: 1, name: 'Energic' },
    { id: 2, name: 'Rhythm' },
    { id: 3, name: 'Bounce' },
    { id: 4, name: 'Hopping' },
    { id: 5, name: 'Strike' },
    { id: 6, name: 'Vibrate' },
  ],
};

export const DEFAULT_PROFILE = H8076_PROFILE;

export function isSupportedSku(sku: string | undefined | null): boolean {
  if (!sku) return false;
  const s = sku.toUpperCase();
  return s === H8076_PROFILE.sku || H8076_PROFILE.aliases.includes(s);
}
