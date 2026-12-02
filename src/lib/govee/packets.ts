/**
 * Pure byte and JSON builders for the Govee H8076 LAN protocol.
 *
 * Every lamp fact here follows docs/research/PROTOCOL.md (binding) and is pinned by the
 * golden vectors in docs/research/test_vectors.json (see packets.test.ts):
 * - 20-byte command frames with an XOR checksum (§3.1), the segment mask (§3.3),
 *   the frame catalogue (§3.5) and the A3 multi-frame upload (§3.5.10);
 * - music frames `33 05 0f` (§4.8);
 * - the LAN UDP datagrams `{"msg":{"cmd":...,"data":{...}}}` (§2), their replies and the
 *   `razer` B2 armed flag (§2.4.5, §5.2).
 *
 * No react-native, expo or store imports: this module runs in jest, on web and on iOS alike.
 * Byte helpers are own code so neither `Buffer` nor `TextEncoder` is needed.
 */
import type { RGB } from '../color';
import type { DiscoveredLamp } from './types';

// ---------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_INDEX[B64[i]] = i;

/** Standard base64 with `=` padding (a 20-byte frame is 28 characters). */
export function toBase64(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = b.length - i;
    const x = (b[i] << 16) | ((n > 1 ? b[i + 1] : 0) << 8) | (n > 2 ? b[i + 2] : 0);
    out += B64[(x >> 18) & 63] + B64[(x >> 12) & 63];
    out += n > 1 ? B64[(x >> 6) & 63] : '=';
    out += n > 2 ? B64[x & 63] : '=';
  }
  return out;
}

/** Decodes standard base64; padding and whitespace are tolerated, other characters throw. */
export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[\s=]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (const ch of clean) {
    const v = B64_INDEX[ch];
    if (v === undefined) throw new RangeError('invalid base64 character');
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

/** Lowercase, contiguous hex (`3301010000…33`). */
export function toHex(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i++) out += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return out;
}

export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

export function utf8Decode(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; ) {
    const c = b[i];
    let cp: number;
    let n: number;
    if (c < 0x80) {
      cp = c;
      n = 1;
    } else if ((c & 0xe0) === 0xc0) {
      cp = c & 0x1f;
      n = 2;
    } else if ((c & 0xf0) === 0xe0) {
      cp = c & 0x0f;
      n = 3;
    } else if ((c & 0xf8) === 0xf0) {
      cp = c & 0x07;
      n = 4;
    } else {
      cp = 0xfffd;
      n = 1;
    }
    for (let k = 1; k < n; k++) {
      const cc = b[i + k];
      if (cc === undefined || (cc & 0xc0) !== 0x80) {
        cp = 0xfffd;
        n = k;
        break;
      }
      cp = (cp << 6) | (cc & 0x3f);
    }
    i += n;
    out += String.fromCodePoint(cp);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 20-byte frames (PROTOCOL.md §3)
// ---------------------------------------------------------------------------

/** Rounds and clamps; a non-finite input (NaN, Infinity from a bad division) falls back to the low bound. */
const clampInt = (v: number, lo: number, hi: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo;

/** A 20-byte frame: body zero-padded to byte 18, byte 19 = XOR of bytes 0-18 (§3.1). */
export function frame(...body: number[]): Uint8Array {
  if (body.length > 19) throw new RangeError('frame body is longer than 19 bytes');
  const f = new Uint8Array(20);
  f.set(body.map((b) => b & 0xff));
  let x = 0;
  for (let i = 0; i < 19; i++) x ^= f[i];
  f[19] = x;
  return f;
}

/** Segment bits 0-15 as a little-endian u16 `[lo, hi]` (§3.3). */
export function segMask(segments: number[]): [number, number] {
  let m = 0;
  for (const i of segments) {
    if (!Number.isInteger(i) || i < 0 || i > 15) throw new RangeError(`segment index out of range: ${i}`);
    m |= 1 << i;
  }
  return [m & 0xff, (m >> 8) & 0xff];
}

/** `33 01 <on>` (§3.5.1). */
export const power = (on: boolean): Uint8Array => frame(0x33, 0x01, on ? 0x01 : 0x00);

/** `33 04 <pct>`, percent scale clamped to 1-100 (§3.5.2). Brightness 0 is not off: use `power(false)`. */
export const brightness = (percent: number): Uint8Array => frame(0x33, 0x04, clampInt(percent, 1, 100));

/** `33 05 15 01 R G B 00 00 00 00 00 <mask>` (§3.5.3). */
export function segColor(rgb: RGB, segments: number[]): Uint8Array {
  const [lo, hi] = segMask(segments);
  return frame(0x33, 0x05, 0x15, 0x01, rgb.r, rgb.g, rgb.b, 0, 0, 0, 0, 0, lo, hi);
}

const companion = (hex: string): RGB => ({
  r: parseInt(hex.slice(0, 2), 16),
  g: parseInt(hex.slice(2, 4), 16),
  b: parseInt(hex.slice(4, 6), 16),
});

/**
 * teh-hippo's write table: the `Rw Gw Bw` companion colour sent beside the Kelvin (§3.5.4).
 * 2000 K and 9000 K are kept as data for the out-of-range vectors; `white` never produces them.
 */
export const WHITE_COMPANION: ReadonlyMap<number, RGB> = new Map<number, RGB>(
  Object.entries({
    2000: 'ff8d0b', 2200: 'ff9829', 2300: 'ff9d33', 2400: 'ffa23c', 2500: 'ffa645', 2600: 'ffaa4d',
    2700: 'ffae54', 2800: 'ffb25b', 2900: 'ffb662', 3000: 'ffb969', 3100: 'ffbd6f', 3200: 'ffc076',
    3300: 'ffc37c', 3400: 'ffc682', 3500: 'ffc987', 3600: 'ffcb8d', 3700: 'ffce92', 3800: 'ffd097',
    3900: 'ffd39c', 4000: 'ffd5a1', 4100: 'ffd7a6', 4200: 'ffd9ab', 4300: 'ffdbaf', 4400: 'ffddb4',
    4500: 'ffdfb8', 4600: 'ffe1bc', 4700: 'ffe2c0', 4800: 'ffe4c4', 4900: 'ffe5c8', 5000: 'ffe7cc',
    5100: 'ffe8d0', 5200: 'ffead3', 5300: 'ffebd7', 5400: 'ffedda', 5500: 'ffeede', 5600: 'ffefe1',
    5700: 'fff0e4', 5800: 'fff1e7', 5900: 'fff3ea', 6000: 'fff4ed', 6100: 'fff5f0', 6200: 'fff6f3',
    6300: 'fff7f7', 6400: 'fff8f8', 6500: 'fff9fb', 9000: 'd9e1ff',
  }).map(([k, hex]) => [Number(k), companion(hex)]),
);

const WHITE_MIN_K = 2200;
const WHITE_MAX_K = 6500;
const clampKelvin = (k: number): number => (Number.isFinite(k) ? Math.min(WHITE_MAX_K, Math.max(WHITE_MIN_K, k)) : WHITE_MIN_K);

/**
 * `33 05 15 01 ff ff ff <K hi> <K lo> <Rw Gw Bw> <mask>` (§3.5.4). The Kelvin is clamped to
 * 2200-6500 and rounded to the nearest 100 K with ties upward (3049 -> 3000, 3050 -> 3100);
 * the rounded value is sent and used for the companion lookup, so the two always agree.
 */
export function white(kelvin: number, segments: number[]): Uint8Array {
  const k = Math.floor(clampKelvin(kelvin) / 100 + 0.5) * 100;
  const c = WHITE_COMPANION.get(k);
  if (!c) throw new RangeError(`no white companion for ${k} K`);
  const [lo, hi] = segMask(segments);
  return frame(0x33, 0x05, 0x15, 0x01, 0xff, 0xff, 0xff, (k >> 8) & 0xff, k & 0xff, c.r, c.g, c.b, lo, hi);
}

/**
 * `33 05 15 02 <pct> <mask>` segment brightness, clamped to 0-100 (§3.5.5).
 * Level 0 is untested over the frame (the cloud allows it); callers paint black instead.
 */
export function segLevel(percent: number, segments: number[]): Uint8Array {
  const [lo, hi] = segMask(segments);
  const level = clampInt(percent, 0, 100); // DEVICE-CHECK L12: level 0 over ptReal is unverified
  return frame(0x33, 0x05, 0x15, 0x02, level, lo, hi);
}

/** `33 a3 <on>`: the firmware's "gradual" register (§3.5.7). */
export const gradient = (on: boolean): Uint8Array => frame(0x33, 0xa3, on ? 0x01 : 0x00);

/** `33 05 04 <code u16 LE> 00` scene play (§3.5.8). */
export const scene = (code: number): Uint8Array => frame(0x33, 0x05, 0x04, code & 0xff, (code >> 8) & 0xff);

/**
 * A3 multi-frame upload (§3.5.10): header `A3 00 01 N type …14 bytes`, middle `A3 i …17 bytes`,
 * closing `A3 FF …`, N = max(2, ceil((len + 3) / 17)). The play frame is not included.
 */
export function a3Upload(type: number, param: Uint8Array): Uint8Array[] {
  const stream = Uint8Array.from([0x01, 0, type, ...param]);
  const pieces = Math.max(2, Math.ceil(stream.length / 17));
  stream[1] = pieces;
  const out: Uint8Array[] = [];
  for (let k = 0; k < pieces; k++) {
    const piece = Array.from(stream.subarray(k * 17, k * 17 + 17));
    const index = k === 0 ? 0x00 : k === pieces - 1 ? 0xff : k;
    out.push(frame(0xa3, index, ...piece));
  }
  return out;
}

/**
 * Everything a scene needs, in send order: the A3 upload of its parameter (library scenes,
 * `sceneType` from h8076_scenes.json, default 2) followed by the play frame; a firmware scene
 * (no parameter) is the play frame alone. Send all of them in one ptReal datagram (§2.4.6).
 */
export function sceneFrames(code: number, param?: Uint8Array | null, sceneType?: number): Uint8Array[] {
  if (!param || param.length === 0) return [scene(code)];
  return [...a3Upload(sceneType ?? 2, param), scene(code)];
}

export interface MusicFrameOptions {
  /** The `33 05 0f` mode byte (`LampProfile.musicModes[].packetCode`, §4.8.2). */
  packetCode: number;
  /** 0-100 from the UI; the lamp byte is 0-99. */
  sensitivity: number;
  /** Fixed colour; absent or null = auto colour. */
  rgb?: RGB | null;
  /** Rhythm (0x04) only: Calm instead of Dynamic. */
  calm?: boolean;
}

/** `33 05 0f <mode> <sensitivity 0-99> [<dynamic>] <00 | 01 R G B>` (§4.8.1, §4.8.3). */
export function music(o: MusicFrameOptions): Uint8Array {
  const body = [0x33, 0x05, 0x0f, o.packetCode & 0xff, clampInt(o.sensitivity, 0, 99)];
  if (o.packetCode === 0x04) body.push(o.calm ? 0x00 : 0x01);
  if (o.rgb) body.push(0x01, o.rgb.r, o.rgb.g, o.rgb.b);
  else body.push(0x00);
  return frame(...body);
}

// ---------------------------------------------------------------------------
// LAN UDP datagrams (PROTOCOL.md §2)
// ---------------------------------------------------------------------------

export type LanCmd = 'scan' | 'turn' | 'brightness' | 'colorwc' | 'devStatus' | 'status' | 'ptReal' | 'razer';

export interface LanDatagram {
  cmd: LanCmd;
  data: Record<string, unknown>;
}

const LAN_CMDS: readonly LanCmd[] = ['scan', 'turn', 'brightness', 'colorwc', 'devStatus', 'status', 'ptReal', 'razer'];

/** Builders for every datagram the app sends; key order matches the `lan.datagram.*` vectors. */
export const lan = {
  scan: (): LanDatagram => ({ cmd: 'scan', data: { account_topic: 'reserve' } }),
  turn: (on: boolean): LanDatagram => ({ cmd: 'turn', data: { value: on ? 1 : 0 } }),
  brightness: (percent: number): LanDatagram => ({ cmd: 'brightness', data: { value: clampInt(percent, 1, 100) } }),
  /** RGB with `colorTemInKelvin` 0: never a colour and a Kelvin together (§2.4.3). */
  color: (rgb: RGB): LanDatagram => ({
    cmd: 'colorwc',
    data: { color: { r: rgb.r, g: rgb.g, b: rgb.b }, colorTemInKelvin: 0 },
  }),
  /** Kelvin (clamped to 2200-6500, never the cloud's 2000/9000) with colour `0,0,0` (§2.4.3). */
  white: (kelvin: number): LanDatagram => ({
    cmd: 'colorwc',
    data: { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: Math.round(clampKelvin(kelvin)) },
  }),
  devStatus: (): LanDatagram => ({ cmd: 'devStatus', data: {} }),
  status: (): LanDatagram => ({ cmd: 'status', data: {} }),
  /** One base64 item per 20-byte frame (§2.4.6). */
  ptReal: (frames: Uint8Array[]): LanDatagram => ({ cmd: 'ptReal', data: { command: frames.map(toBase64) } }),
  /** One `BB` dialect frame (§5.2). */
  razer: (pt: Uint8Array): LanDatagram => ({ cmd: 'razer', data: { pt: toBase64(pt) } }),
};

/** One `BB` dialect frame: `BB <len hi> <len lo> <opcode> <payload> <XOR of every preceding byte>` (§5.2). */
export function razerFrame(opcode: number, payload: number[]): Uint8Array {
  const out = new Uint8Array(payload.length + 5);
  out[0] = 0xbb;
  out[1] = (payload.length >> 8) & 0xff;
  out[2] = payload.length & 0xff;
  out[3] = opcode & 0xff;
  let xor = 0;
  for (let i = 0; i < payload.length; i++) out[4 + i] = payload[i]! & 0xff;
  for (let i = 0; i < out.length - 1; i++) xor ^= out[i]!;
  out[out.length - 1] = xor;
  return out;
}

/** `B1 01`: arms the DreamView channel (`vec razer.arm`). */
export const razerArm = (): Uint8Array => razerFrame(0xb1, [1]);
/** `B1 00`: disarms it; the lamp goes back to the look it had (`vec razer.disarm`). */
export const razerDisarm = (): Uint8Array => razerFrame(0xb1, [0]);

/** `B0 <gradient> <n> (R G B) x n`: one colour per zone, zone 0 first; 1-255 zones (§5.2). */
export function razerColors(zones: RGB[], gradient = false): Uint8Array {
  const picked = zones.slice(0, 255);
  const payload: number[] = [gradient ? 1 : 0, picked.length];
  for (const c of picked) payload.push(clampInt(c.r, 0, 255), clampInt(c.g, 0, 255), clampInt(c.b, 0, 255));
  return razerFrame(0xb0, payload);
}

/** Compact UTF-8 JSON `{"msg":{"cmd":...,"data":{...}}}` (§2.1). */
export function encodeLan(d: LanDatagram): Uint8Array {
  return utf8Encode(JSON.stringify({ msg: { cmd: d.cmd, data: d.data } }));
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The inner message of a datagram, or null for non-JSON, a missing `msg.cmd` or non-object `data`. */
export function decodeLan(b: Uint8Array): LanDatagram | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(b));
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed.msg)) return null;
  const { cmd, data } = parsed.msg;
  if (typeof cmd !== 'string' || !(LAN_CMDS as readonly string[]).includes(cmd)) return null;
  if (!isRecord(data)) return null;
  return { cmd: cmd as LanCmd, data };
}

const VERSION_FIELDS = ['bleVersionHard', 'bleVersionSoft', 'wifiVersionHard', 'wifiVersionSoft'] as const;

/** A `scan` reply (§2.3.2). `ip` is the datagram's source address, not the body's `ip` field. */
export function parseScanReply(d: LanDatagram, sourceIp: string): DiscoveredLamp | null {
  if (d.cmd !== 'scan') return null;
  const { device, sku } = d.data;
  if (typeof device !== 'string' || typeof sku !== 'string') return null;
  const lamp: DiscoveredLamp = { ip: sourceIp, device, sku };
  for (const field of VERSION_FIELDS) {
    const v = d.data[field];
    if (typeof v === 'string') lamp[field] = v;
  }
  return lamp;
}

export interface DevStatus {
  on: boolean;
  brightness: number;
  color: RGB;
  kelvin: number;
}

const toSignedByte = (n: number): number => {
  const b = Math.trunc(n) & 0xff;
  return b > 127 ? b - 256 : b;
};

const toRgb = (v: unknown): RGB => {
  if (!isRecord(v)) return { r: 0, g: 0, b: 0 };
  const ch = (x: unknown) => (typeof x === 'number' ? Math.trunc(x) & 0xff : 0);
  return { r: ch(v.r), g: ch(v.g), b: ch(v.b) };
};

/** A `devStatus` reply (§2.4.4): `onOff` 0/1 or boolean, `brightness` as a signed byte (200 -> -56). */
export function parseDevStatus(d: LanDatagram): DevStatus | null {
  if (d.cmd !== 'devStatus') return null;
  const { onOff, brightness: bri, color, colorTemInKelvin } = d.data;
  let on: boolean;
  if (typeof onOff === 'boolean') on = onOff;
  else if (onOff === 0 || onOff === 1) on = onOff === 1;
  else return null;
  if (typeof bri !== 'number') return null;
  return {
    on,
    brightness: toSignedByte(bri),
    color: toRgb(color),
    kelvin: typeof colorTemInKelvin === 'number' ? Math.trunc(colorTemInKelvin) : 0,
  };
}

/**
 * The `razer` armed flag of a `status` reply (§2.4.5): `pt` decodes to `bb .. .. b2 <flag>`.
 * The captured length bytes are swapped, so the frame is parsed leniently: `b2` at index 3,
 * the flag right after it. Null when there is no such frame.
 */
export function parseStatusArmed(d: LanDatagram): boolean | null {
  // DEVICE-CHECK L7: the status reply and its B2 flag are an H6008 capture, unverified on the H8076
  if (d.cmd !== 'status' || typeof d.data.pt !== 'string') return null;
  let pt: Uint8Array;
  try {
    pt = fromBase64(d.data.pt);
  } catch {
    return null;
  }
  if (pt.length < 5 || pt[0] !== 0xbb || pt[3] !== 0xb2) return null;
  return pt[4] !== 0;
}
