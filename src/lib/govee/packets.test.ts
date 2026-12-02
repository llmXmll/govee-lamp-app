import scenes from '../../../docs/research/h8076_scenes.json';
import type { RGB } from '../color';
import {
  a3Upload,
  brightness,
  decodeLan,
  encodeLan,
  frame,
  fromBase64,
  gradient,
  lan,
  music,
  parseDevStatus,
  parseScanReply,
  parseStatusArmed,
  power,
  scene,
  sceneFrames,
  segColor,
  segLevel,
  segMask,
  toBase64,
  toHex,
  utf8Decode,
  utf8Encode,
  white,
  WHITE_COMPANION,
} from './packets';
import { ALL_VECTORS, vecBase64, vecBytes, vecHex } from './vectors.testutil';

const ALL7 = [0, 1, 2, 3, 4, 5, 6];
const RED: RGB = { r: 255, g: 0, b: 0 };
const GREEN: RGB = { r: 0, g: 255, b: 0 };
const BLUE: RGB = { r: 0, g: 0, b: 255 };
const BLACK: RGB = { r: 0, g: 0, b: 0 };

/** PROTOCOL.md §2.3.2: a real H6008 scan reply (IP and MAC redacted). */
const SCAN_REPLY_H6008 =
  '{"msg":{"cmd":"scan","data":{"ip":"192.0.2.10","device":"AA:BB:CC:DD:EE:FF","sku":"H6008","bleVersionHard":"1.07.03","bleVersionSoft":"1.01.12","wifiVersionHard":"1.07.03","wifiVersionSoft":"1.01.12"}}}';
/** PROTOCOL.md §2.4.4: devStatus reply. */
const DEV_STATUS_REPLY =
  '{"msg":{"cmd":"devStatus","data":{"onOff":1,"brightness":100,"color":{"r":255,"g":0,"b":0},"colorTemInKelvin":0}}}';

function sceneParam(code: number): Uint8Array {
  const entry = scenes.find((s) => s.code === code);
  if (!entry || typeof entry.paramBase64 !== 'string') throw new Error(`no paramBase64 for scene ${code}`);
  return fromBase64(entry.paramBase64);
}

function sceneVectors(prefix: string, n: number): string {
  return Array.from({ length: n }, (_, i) => vecHex(`${prefix}.${i + 1}of${n}`)).join('');
}

const hexAll = (frames: Uint8Array[]): string => frames.map(toHex).join('');

describe('golden vectors are self-consistent', () => {
  test('there are 269 of them', () => {
    expect(ALL_VECTORS).toHaveLength(269);
  });

  test.each(ALL_VECTORS)('$name is self-consistent', (v) => {
    expect(toHex(fromBase64(v.base64))).toBe(v.hex);
    expect(toBase64(vecBytes(v.name))).toBe(v.base64);
    if (/^(frame|a3|seq)\./.test(v.name)) {
      const b = fromBase64(v.base64);
      expect(b).toHaveLength(20);
      let x = 0;
      for (let i = 0; i < 19; i++) x ^= b[i];
      expect(b[19]).toBe(x);
    }
  });
});

describe('bytes', () => {
  test('toHex is lowercase and contiguous', () => {
    expect(toHex(Uint8Array.from([0, 0xab, 0xff]))).toBe('00abff');
    expect(toHex(new Uint8Array(0))).toBe('');
  });

  test('base64 round-trips every remainder length with = padding', () => {
    for (const len of [0, 1, 2, 3, 4, 5, 19, 20]) {
      const b = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 11) & 0xff);
      const s = toBase64(b);
      expect(s.length % 4).toBe(0);
      expect(Array.from(fromBase64(s))).toEqual(Array.from(b));
    }
    expect(toBase64(Uint8Array.from([0xff, 0xfe]))).toBe('//4=');
  });

  test('utf8 encode and decode round-trip ASCII, 2-, 3- and 4-byte sequences', () => {
    const s = 'lamp é 中 😀';
    const b = utf8Encode(s);
    expect(Array.from(b)).toEqual([
      0x6c, 0x61, 0x6d, 0x70, 0x20, 0xc3, 0xa9, 0x20, 0xe4, 0xb8, 0xad, 0x20, 0xf0, 0x9f, 0x98, 0x80,
    ]);
    expect(utf8Decode(b)).toBe(s);
  });
});

describe('frames', () => {
  test('frame pads to 20 bytes with the XOR in byte 19', () => {
    expect(toHex(frame(0x33, 0x01, 0x01))).toBe(vecHex('frame.power.on'));
    expect(frame()).toHaveLength(20);
    expect(frame(...new Array<number>(19).fill(1))).toHaveLength(20);
    expect(() => frame(...new Array<number>(20).fill(0))).toThrow(RangeError);
  });

  test('segMask is the little-endian u16 of the segment bits', () => {
    expect(segMask(ALL7)).toEqual([0x7f, 0x00]);
    expect(segMask([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])).toEqual([0xff, 0x3f]);
    expect(segMask([15])).toEqual([0x00, 0x80]);
    expect(segMask([])).toEqual([0x00, 0x00]);
    expect(() => segMask([16])).toThrow(RangeError);
    expect(() => segMask([-1])).toThrow(RangeError);
  });

  test('power', () => {
    expect(toHex(power(true))).toBe(vecHex('frame.power.on'));
    expect(toHex(power(false))).toBe(vecHex('frame.power.off'));
  });

  test('brightness clamps to 1-100', () => {
    expect(toHex(brightness(50))).toBe(vecHex('frame.brightness.pct50'));
    expect(toHex(brightness(100))).toBe(vecHex('frame.brightness.pct100'));
    expect(toHex(brightness(1))).toBe(vecHex('frame.brightness.pct1'));
    expect(toHex(brightness(0))).toBe(vecHex('frame.brightness.pct1'));
    expect(toHex(brightness(250))).toBe(vecHex('frame.brightness.pct100'));
    expect(toHex(brightness(49.6))).toBe(vecHex('frame.brightness.pct50'));
    expect(toHex(brightness(NaN))).toBe(vecHex('frame.brightness.pct1'));
    expect(toHex(brightness(Infinity))).toBe(vecHex('frame.brightness.pct1')); // non-finite -> low bound
  });

  test('segColor', () => {
    expect(toHex(segColor(RED, ALL7))).toBe(vecHex('frame.color.red.all7'));
    expect(toHex(segColor(GREEN, ALL7))).toBe(vecHex('frame.color.green.all7'));
    expect(toHex(segColor(BLUE, ALL7))).toBe(vecHex('frame.color.blue.all7'));
    expect(toHex(segColor(BLACK, ALL7))).toBe(vecHex('frame.color.black.all7'));
    expect(toHex(segColor({ r: 0x8b, g: 0, b: 0xff }, [3, 4, 5, 6]))).toBe(vecHex('frame.color.purple.seg3-6'));
    expect(toHex(segColor({ r: 0xff, g: 0x7f, b: 0 }, [0]))).toBe(vecHex('frame.color.orange.seg0'));
    expect(toHex(segColor(BLUE, [6]))).toBe(vecHex('frame.color.blue.seg6'));
    expect(toHex(segColor(RED, [7]))).toBe(vecHex('frame.color.red.seg7probe'));
    for (let i = 0; i < 7; i++) expect(toHex(segColor(RED, [i]))).toBe(vecHex(`frame.color.red.seg${i}`));
  });

  test('white: table companion, big-endian Kelvin, mask', () => {
    for (const k of [2200, 2700, 3000, 4000, 5000, 6500]) {
      expect(toHex(white(k, ALL7))).toBe(vecHex(`frame.white.k${k}.all7`));
    }
    expect(toHex(white(4000, [0, 1, 2]))).toBe(vecHex('frame.white.k4000.seg0-2'));
  });

  test('white rounds to the nearest 100 K with ties upward and clamps to 2200-6500', () => {
    expect(toHex(white(3049, ALL7))).toBe(vecHex('frame.white.k3000.all7'));
    expect(toHex(white(3050, ALL7))).toBe(vecHex('frame.white.k3100.all7'));
    expect(toHex(white(3050, ALL7))).toBe(vecHex('frame.white.k3050.all7'));
    expect(toHex(white(3049, ALL7))).toBe(vecHex('frame.white.k3049.all7'));
    expect(toHex(white(1500, ALL7))).toBe(vecHex('frame.white.k2200.all7'));
    expect(toHex(white(7000, ALL7))).toBe(vecHex('frame.white.k6500.all7'));
  });

  test('WHITE_COMPANION keeps 2000 and 9000 as data for the out-of-range vectors', () => {
    expect(WHITE_COMPANION.size).toBe(46);
    const w = (k: number, rgb: RGB) =>
      frame(0x33, 0x05, 0x15, 0x01, 0xff, 0xff, 0xff, k >> 8, k & 0xff, rgb.r, rgb.g, rgb.b, 0x7f, 0x00);
    expect(toHex(w(2000, WHITE_COMPANION.get(2000)!))).toBe(vecHex('frame.white.k2000.all7'));
    expect(toHex(w(9000, WHITE_COMPANION.get(9000)!))).toBe(vecHex('frame.white.k9000.all7'));
    expect(WHITE_COMPANION.get(2700)).toEqual({ r: 0xff, g: 0xae, b: 0x54 });
  });

  test('segLevel clamps to 0-100 with the mask at bytes 5-6', () => {
    expect(toHex(segLevel(100, ALL7))).toBe(vecHex('frame.segbright.pct100.all7'));
    expect(toHex(segLevel(50, [0]))).toBe(vecHex('frame.segbright.pct50.seg0'));
    expect(toHex(segLevel(20, [4, 5, 6]))).toBe(vecHex('frame.segbright.pct20.seg4-6'));
    expect(toHex(segLevel(30, [4, 5, 6]))).toBe(vecHex('frame.segbright.pct30.seg4-6'));
    expect(toHex(segLevel(0, [3]))).toBe(vecHex('frame.segbright.pct0.seg3'));
    expect(toHex(segLevel(-5, [3]))).toBe(vecHex('frame.segbright.pct0.seg3'));
    expect(toHex(segLevel(140, ALL7))).toBe(vecHex('frame.segbright.pct100.all7'));
  });

  test('gradient', () => {
    expect(toHex(gradient(true))).toBe(vecHex('frame.gradient.on'));
    expect(toHex(gradient(false))).toBe(vecHex('frame.gradient.off'));
  });

  test('scene code is a u16 little-endian', () => {
    expect(toHex(scene(22))).toBe(vecHex('frame.scene.rainbow.22'));
    expect(toHex(scene(402))).toBe(vecHex('frame.scene.layered.402'));
    expect(toHex(scene(10191))).toBe(vecHex('frame.scene.lasswellt.10191'));
    expect(toHex(scene(2))).toBe(vecHex('frame.scene.night_light.2'));
    expect(toHex(scene(99))).toBe(vecHex('frame.scene.white_light.99'));
  });

  test('a3Upload: the 14-byte edge case keeps the terminated form', () => {
    const param = Uint8Array.from({ length: 14 }, (_, i) => i + 1);
    expect(hexAll(a3Upload(2, param))).toBe(sceneVectors('a3.edge.param14', 2));
  });

  test('sceneFrames: A3 upload plus play frame, in order', () => {
    expect(hexAll(sceneFrames(2461, sceneParam(2461), 2))).toBe(sceneVectors('a3.scene.study_2461', 3));
    expect(hexAll(sceneFrames(2156, sceneParam(2156), 2))).toBe(sceneVectors('a3.scene.forest_2156', 7));
    expect(hexAll(sceneFrames(2143, sceneParam(2143), 2))).toBe(sceneVectors('a3.scene.movie_2143', 6));
    expect(hexAll(sceneFrames(13545, sceneParam(13545), 2))).toBe(sceneVectors('a3.scene.new_years_13545', 13));
  });

  test('sceneFrames without a parameter is the play frame alone; sceneType defaults to 2', () => {
    expect(sceneFrames(22).map(toHex)).toEqual([vecHex('frame.scene.rainbow.22')]);
    expect(sceneFrames(22, null).map(toHex)).toEqual([vecHex('frame.scene.rainbow.22')]);
    expect(sceneFrames(22, new Uint8Array(0)).map(toHex)).toEqual([vecHex('frame.scene.rainbow.22')]);
    expect(hexAll(sceneFrames(2461, sceneParam(2461)))).toBe(sceneVectors('a3.scene.study_2461', 3));
  });

  const MUSIC: Array<[string, number, number, RGB | null, boolean | undefined]> = [
    ['energic.auto.s99', 0x00, 99, null, undefined],
    ['energic.red.s99', 0x00, 99, RED, undefined],
    ['rhythm_dynamic.auto.s99', 0x04, 99, null, undefined],
    ['rhythm_dynamic.auto.s99', 0x04, 99, null, false],
    ['rhythm_calm.auto.s99', 0x04, 100, null, true],
    ['rhythm_dynamic.red.s99', 0x04, 99, RED, undefined],
    ['bounce.auto.s99', 0x08, 99, null, undefined],
    ['bounce.red.s99', 0x08, 99, RED, undefined],
    ['bounce.auto.s50', 0x08, 50, null, undefined],
    ['hopping.auto.s99', 0x02, 99, null, undefined],
    ['hopping.red.s99', 0x02, 99, RED, undefined],
    ['hopping.ff8c00.s75', 0x02, 75, { r: 255, g: 0x8c, b: 0 }, undefined],
    ['strike.auto.s99', 0x06, 99, null, undefined],
    ['strike.red.s99', 0x06, 99, RED, undefined],
    ['vibrate.auto.s99', 0x07, 99, null, undefined],
    ['vibrate.red.s99', 0x07, 99, RED, undefined],
  ];

  test.each(MUSIC)('music frame.music.%s', (name, packetCode, sensitivity, rgb, calm) => {
    expect(toHex(music({ packetCode, sensitivity, rgb, calm }))).toBe(vecHex(`frame.music.${name}`));
  });

  test('music covers every frame.music.* vector that is not a selector or v3 frame', () => {
    const covered = new Set(MUSIC.map(([name]) => `frame.music.${name}`));
    const expected = ALL_VECTORS.map((v) => v.name).filter(
      (n) => n.startsWith('frame.music.') && !n.includes('.selector.'),
    );
    expect(expected.every((n) => covered.has(n))).toBe(true);
    expect(expected).toHaveLength(15);
  });

  test('music clamps and rounds the sensitivity byte', () => {
    expect(toHex(music({ packetCode: 0x08, sensitivity: 49.6 }))).toBe(vecHex('frame.music.bounce.auto.s50'));
    expect(music({ packetCode: 0x08, sensitivity: -3 })[4]).toBe(0);
    expect(music({ packetCode: 0x08, sensitivity: 500 })[4]).toBe(99);
    expect(music({ packetCode: 0x08, sensitivity: NaN })[4]).toBe(0);
    expect(segLevel(NaN, [3])[4]).toBe(0);
  });
});

describe('LAN datagrams', () => {
  const enc = (d: ReturnType<typeof lan.scan>) => toHex(encodeLan(d));

  test('encodeLan matches the lan.datagram.* vectors byte for byte', () => {
    expect(enc(lan.scan())).toBe(vecHex('lan.datagram.scan'));
    expect(enc(lan.turn(true))).toBe(vecHex('lan.datagram.turn.on'));
    expect(enc(lan.turn(false))).toBe(vecHex('lan.datagram.turn.off'));
    expect(enc(lan.brightness(50))).toBe(vecHex('lan.datagram.brightness.50'));
    expect(enc(lan.color(RED))).toBe(vecHex('lan.datagram.colorwc.red'));
    expect(enc(lan.white(4000))).toBe(vecHex('lan.datagram.colorwc.white4000'));
    expect(enc(lan.devStatus())).toBe(vecHex('lan.datagram.devStatus'));
    expect(enc(lan.status())).toBe(vecHex('lan.datagram.status'));
    expect(enc(lan.ptReal([power(true)]))).toBe(vecHex('lan.datagram.ptReal.poweron'));
    const rainbow = Array.from({ length: 7 }, (_, i) => vecBytes(`seq.rainbow7.${i + 1}of7`));
    expect(enc(lan.ptReal(rainbow))).toBe(vecHex('lan.datagram.ptReal.rainbow7'));
    expect(enc(lan.ptReal(sceneFrames(2461, sceneParam(2461), 2)))).toBe(vecHex('lan.datagram.ptReal.study_2461'));
    expect(enc(lan.razer(vecBytes('razer.arm')))).toBe(vecHex('lan.datagram.razer.arm'));
  });

  test('the builders expose cmd and data; brightness is clamped to 1-100, Kelvin rounded', () => {
    expect(lan.turn(true)).toEqual({ cmd: 'turn', data: { value: 1 } });
    expect(lan.brightness(50)).toEqual({ cmd: 'brightness', data: { value: 50 } });
    expect(lan.brightness(0).data).toEqual({ value: 1 });
    expect(lan.brightness(49.6).data).toEqual({ value: 50 });
    expect(lan.brightness(300).data).toEqual({ value: 100 });
    expect(lan.white(2699.6).data).toEqual({ color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 2700 });
  });

  test('lan.white clamps the Kelvin to 2200-6500: 9000 K is never sent', () => {
    expect(lan.white(9000).data).toEqual({ color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 6500 });
    expect(lan.white(1500).data).toEqual({ color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 2200 });
    expect(lan.white(6500).data).toEqual({ color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 6500 });
  });

  test('non-finite numbers fall back to the low bound instead of NaN', () => {
    expect(lan.brightness(NaN).data).toEqual({ value: 1 });
    expect(lan.brightness(-Infinity).data).toEqual({ value: 1 });
    expect(utf8Decode(encodeLan(lan.brightness(NaN)))).not.toContain('null');
    expect(lan.white(NaN).data).toEqual({ color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 2200 });
    expect(lan.white(4000)).toEqual({
      cmd: 'colorwc',
      data: { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 4000 },
    });
  });

  test('decodeLan returns the inner message or null', () => {
    expect(decodeLan(vecBytes('lan.datagram.turn.on'))).toEqual({ cmd: 'turn', data: { value: 1 } });
    expect(decodeLan(utf8Encode('not json'))).toBeNull();
    expect(decodeLan(utf8Encode('{"msg":{}}'))).toBeNull();
    expect(decodeLan(utf8Encode('{"msg":{"cmd":"turn","data":5}}'))).toBeNull();
    expect(decodeLan(utf8Encode('{"msg":{"cmd":"turn","data":null}}'))).toBeNull();
    expect(decodeLan(utf8Encode('{"msg":{"cmd":"turn","data":[1]}}'))).toBeNull();
    expect(decodeLan(utf8Encode('[1,2]'))).toBeNull();
    expect(decodeLan(utf8Encode('{"msg":{"cmd":7,"data":{}}}'))).toBeNull();
    expect(decodeLan(new Uint8Array(0))).toBeNull();
  });

  test('parseScanReply takes the source IP and copies the version strings', () => {
    const d = decodeLan(utf8Encode(SCAN_REPLY_H6008));
    expect(d).not.toBeNull();
    expect(parseScanReply(d!, '192.0.2.99')).toEqual({
      ip: '192.0.2.99',
      device: 'AA:BB:CC:DD:EE:FF',
      sku: 'H6008',
      bleVersionHard: '1.07.03',
      bleVersionSoft: '1.01.12',
      wifiVersionHard: '1.07.03',
      wifiVersionSoft: '1.01.12',
    });
    expect(parseScanReply({ cmd: 'scan', data: { device: 'AA:BB', sku: 'H8076' } }, '1.2.3.4')).toEqual({
      ip: '1.2.3.4',
      device: 'AA:BB',
      sku: 'H8076',
    });
    expect(parseScanReply({ cmd: 'scan', data: { device: 'AA:BB', sku: 'H8076', bleVersionHard: 7 } }, '1.2.3.4')).toEqual({
      ip: '1.2.3.4',
      device: 'AA:BB',
      sku: 'H8076',
    });
    expect(parseScanReply({ cmd: 'scan', data: { sku: 'H8076' } }, '1.2.3.4')).toBeNull();
    expect(parseScanReply({ cmd: 'scan', data: { device: 'AA:BB' } }, '1.2.3.4')).toBeNull();
    expect(parseScanReply({ cmd: 'devStatus', data: { device: 'AA:BB', sku: 'H8076' } }, '1.2.3.4')).toBeNull();
  });

  test('parseDevStatus reads onOff 0/1 or boolean and a signed brightness byte', () => {
    expect(parseDevStatus(decodeLan(utf8Encode(DEV_STATUS_REPLY))!)).toEqual({
      on: true,
      brightness: 100,
      color: RED,
      kelvin: 0,
    });
    expect(
      parseDevStatus({
        cmd: 'devStatus',
        data: { onOff: false, brightness: 200, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 2700 },
      }),
    ).toEqual({ on: false, brightness: -56, color: BLACK, kelvin: 2700 });
    expect(parseDevStatus({ cmd: 'devStatus', data: { onOff: 0, brightness: 1 } })).toEqual({
      on: false,
      brightness: 1,
      color: BLACK,
      kelvin: 0,
    });
    expect(parseDevStatus({ cmd: 'devStatus', data: {} })).toBeNull();
    expect(parseDevStatus({ cmd: 'devStatus', data: { onOff: 2, brightness: 1 } })).toBeNull();
    expect(parseDevStatus({ cmd: 'status', data: { onOff: 1, brightness: 1 } })).toBeNull();
  });

  test('parseStatusArmed reads the B2 flag leniently', () => {
    expect(parseStatusArmed({ cmd: 'status', data: { pt: vecBase64('razer.status_pt.idle_capture') } })).toBe(false);
    expect(parseStatusArmed({ cmd: 'status', data: { pt: toBase64(Uint8Array.from([0xbb, 0x00, 0x01, 0xb2, 0x01, 0x09])) } })).toBe(true);
    expect(parseStatusArmed({ cmd: 'status', data: {} })).toBeNull();
    expect(parseStatusArmed({ cmd: 'status', data: { pt: vecBase64('razer.arm') } })).toBeNull();
    expect(parseStatusArmed({ cmd: 'status', data: { pt: '!!!' } })).toBeNull();
    expect(parseStatusArmed({ cmd: 'devStatus', data: { pt: vecBase64('razer.status_pt.idle_capture') } })).toBeNull();
  });
});

describe('razer (DreamView) frames built here match the golden vectors', () => {
  const { razerArm, razerColors, razerDisarm, razerFrame } = jest.requireActual<typeof import('./packets')>('./packets');
  const { vecHex: hex } = jest.requireActual<typeof import('./vectors.testutil')>('./vectors.testutil');
  const R = { r: 255, g: 0, b: 0 };
  const G = { r: 0, g: 255, b: 0 };
  const B = { r: 0, g: 0, b: 255 };

  test('arm and disarm', () => {
    expect(toHex(razerArm())).toBe(hex('razer.arm'));
    expect(toHex(razerDisarm())).toBe(hex('razer.disarm'));
  });

  test('B0 colour frames: length counts the payload, XOR closes the frame', () => {
    expect(toHex(razerColors([R, G, B]))).toBe(hex('razer.b0.zones3_rgb'));
    expect(toHex(razerColors([R, G]))).toBe(hex('razer.b0.zones2'));
    expect(toHex(razerColors(Array.from({ length: 14 }, (_, i) => (i % 2 === 0 ? R : B))))).toBe(hex('razer.b0.zones14_redblue'));
  });

  test('channels are clamped to bytes and the gradient flag is byte 4', () => {
    const f = razerColors([{ r: 300, g: -4, b: 12.6 }], true);
    expect(Array.from(f.slice(0, 9))).toEqual([0xbb, 0x00, 0x05, 0xb0, 1, 1, 255, 0, 13]);
    expect(razerFrame(0xb1, [1]).length).toBe(6);
  });
});
