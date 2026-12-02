/**
 * Govee H8076 / H8076A floor lamp ("Floor Lamp Lite / Basic"): RGBICW, one bar.
 *
 * Source: docs/research/PROTOCOL.md §8 (§8.6.4 is this object) and docs/research/h8076_profile.json.
 * 7 segments (indexes 0-6, 14 ICs behind them), brightness 1-100, white sent as 2200-6500 K (the cloud
 * declares 2000-9000 K, never sent), music modes Energic=1 ... Vibrate=6 with their `33 05 0f` bytes.
 * Facts not yet measured on the lamp carry a DEVICE-CHECK comment naming the PROTOCOL.md §10.2 step;
 * Lamp Lab measures them into `LampCapabilities` (capabilities.ts), which `applyCapabilities` lays
 * over this profile at runtime.
 */
import type { LampProfile } from './types';

export const H8076_PROFILE: LampProfile = {
  sku: 'H8076',
  aliases: ['H8076A'],
  displayName: 'Govee Floor Lamp',
  segments: 7, // cloud size.max 7; 14 ICs behind them (DEVICE-CHECK L8: bit 7 of the mask)
  segmentOrder: 'bottom-to-top', // DEVICE-CHECK L9: convention only
  brightness: { min: 1, max: 100 },
  kelvin: { min: 2200, max: 6500 }, // DEVICE-CHECK L5: calibrate; the cloud declares 2000-9000
  musicModes: [
    { id: 1, name: 'Energic', packetCode: 0x00 },
    { id: 2, name: 'Rhythm', packetCode: 0x04 },
    { id: 3, name: 'Bounce', packetCode: 0x08 },
    { id: 4, name: 'Hopping', packetCode: 0x02 },
    { id: 5, name: 'Strike', packetCode: 0x06 }, // DEVICE-CHECK L15: low confidence
    { id: 6, name: 'Vibrate', packetCode: 0x07 }, // DEVICE-CHECK L15: low confidence
  ],
};

export const DEFAULT_PROFILE = H8076_PROFILE;

export function isSupportedSku(sku: string | undefined | null): boolean {
  if (!sku) return false;
  const s = sku.toUpperCase();
  return s === H8076_PROFILE.sku || H8076_PROFILE.aliases.includes(s);
}
