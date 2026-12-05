import type { RGB } from '../color';
import { DEFAULT_CAPABILITIES, type LampCapabilities } from './capabilities';
import {
  LAB_COPY,
  LAB_ORDER,
  LAB_RATES_HZ,
  LAB_SILENCE_LIMIT,
  LAB_SWEEP_PROGRAM,
  LAB_TIMING,
  mergeCapabilities,
  startLampLab,
  type LabProgress,
  type LabQuestion,
  type LampLabDeps,
  type LampLabRun,
} from './lampLab';
import type { LanClient, SendOptions } from './lanClient';
import { encodeLan, fromBase64, razerColors, segColor, toBase64, toHex, white as whiteFrame, type LanDatagram } from './packets';
import { H8076_PROFILE } from './profile';
import type { LampLabProbeId, LampLabProbeResult } from '../store/types';
import type { DiscoveredLamp, Frame } from './types';
import { vecBase64, vecBytes, vecHex } from './vectors.testutil';

const IP = '192.168.1.42';
const LAMP: DiscoveredLamp = {
  ip: IP,
  device: 'AA:BB:CC:DD:EE:FF:00:82',
  sku: 'H8076',
  bleVersionHard: '3.01.01',
  bleVersionSoft: '1.02.03',
  wifiVersionHard: '1.00.10',
  wifiVersionSoft: '1.02.05',
};
const RED: RGB = { r: 255, g: 0, b: 0 };
/** The look the lamp shows before the run; the restore must bring it back. */
const INITIAL: RGB = { r: 10, g: 20, b: 30 };

// ---------------------------------------------------------------------------
// Fakes: a scripted lamp behind a recording LanClient
// ---------------------------------------------------------------------------

interface Sent {
  d: LanDatagram;
  o: SendOptions;
  at: number;
  /** send() or request() */
  kind: 'send' | 'request';
}

interface FakeLampOptions {
  probe?: DiscoveredLamp | null;
  /** devStatus reply delays, cycled; default 10 ms. */
  replyDelaysMs?: number[];
  /** How long after `turn` 1 devStatus reports on. Default 350 (-> wakeMs 400). */
  wakeAfterMs?: number;
  /** What devStatus reports after a colorwc Kelvin. Default: clamp 2200-6500. */
  kelvinEcho?: (requested: number) => number;
  /** false: the lamp answers no `status` request. Default true. */
  statusReplies?: boolean;
  /** Hand-off delay reported in every send receipt. Default 0. */
  queuedMs?: number;
  /** The first N devStatus requests get no reply. Default 0. */
  silentDevStatusCount?: number;
}

function fakeLamp(opts: FakeLampOptions = {}) {
  const sent: Sent[] = [];
  const lamp = {
    on: true,
    brightness: 60,
    color: { ...INITIAL },
    kelvin: 0,
    armed: false,
    turnedOnAt: -Infinity,
    /** devStatus requests get no reply while true. */
    silentDevStatus: false,
    /** The next N devStatus requests get no reply. */
    silentDevStatusCount: opts.silentDevStatusCount ?? 0,
    /** every request (any cmd) gets no reply while true. */
    silentAll: false,
    queuedMs: opts.queuedMs ?? 0,
  };
  const delays = opts.replyDelaysMs ?? [10];
  let replies = 0;
  const wakeAfterMs = opts.wakeAfterMs ?? 350;
  const kelvinEcho = opts.kelvinEcho ?? ((k: number) => Math.min(6500, Math.max(2200, k)));

  const apply = (d: LanDatagram) => {
    if (d.cmd === 'turn') {
      const on = d.data.value === 1;
      if (on && !lamp.on) lamp.turnedOnAt = Date.now();
      lamp.on = on;
    } else if (d.cmd === 'brightness') {
      lamp.brightness = d.data.value as number;
    } else if (d.cmd === 'colorwc') {
      const k = d.data.colorTemInKelvin as number;
      if (k > 0) {
        lamp.kelvin = kelvinEcho(k);
        lamp.color = { r: 0, g: 0, b: 0 };
      } else {
        lamp.color = { ...(d.data.color as RGB) };
        lamp.kelvin = 0;
      }
    } else if (d.cmd === 'razer') {
      const pt = d.data.pt as string;
      if (pt === vecBase64('razer.arm')) lamp.armed = true;
      if (pt === vecBase64('razer.disarm')) lamp.armed = false;
    }
  };

  const reply = (d: LanDatagram): LanDatagram | null => {
    if (lamp.silentAll) return null;
    if (d.cmd === 'devStatus') {
      if (lamp.silentDevStatus) return null;
      if (lamp.silentDevStatusCount > 0) {
        lamp.silentDevStatusCount--;
        return null;
      }
      const on = lamp.on && Date.now() - lamp.turnedOnAt >= wakeAfterMs;
      return {
        cmd: 'devStatus',
        data: { onOff: on ? 1 : 0, brightness: lamp.brightness, color: { ...lamp.color }, colorTemInKelvin: lamp.kelvin },
      };
    }
    if (d.cmd === 'status') {
      if (opts.statusReplies === false) return null;
      const flag = lamp.armed ? 1 : 0;
      return { cmd: 'status', data: { pt: toBase64(Uint8Array.from([0xbb, 0x01, 0x00, 0xb2, flag, 0x08 ^ flag])) } };
    }
    return null;
  };

  const client: Pick<LanClient, 'send' | 'request' | 'probe' | 'pending'> = {
    send: jest.fn((_ip: string, d: LanDatagram, o: SendOptions = {}) => {
      sent.push({ d, o, at: Date.now(), kind: 'send' });
      apply(d);
      return Promise.resolve({ queuedMs: lamp.queuedMs });
    }),
    request: jest.fn((_ip: string, d: LanDatagram, timeoutMs: number) => {
      sent.push({ d, o: {}, at: Date.now(), kind: 'request' });
      const body = reply(d);
      return new Promise<LanDatagram | null>((resolve) => {
        if (body) {
          const delay = delays[replies++ % delays.length];
          setTimeout(() => resolve(body), delay);
        } else setTimeout(() => resolve(null), timeoutMs);
      });
    }),
    probe: jest.fn(() => {
      const answer = opts.probe === undefined ? LAMP : opts.probe;
      return new Promise<DiscoveredLamp | null>((resolve) => setTimeout(() => resolve(answer), answer ? 20 : 1500));
    }),
    pending: () => 0,
  };
  return { client, sent, lamp };
}

/** Every answer the happy run gives, by question text. 'HANG' never answers (rejects on abort). */
const HAPPY_ANSWERS: Record<string, string> = {
  'Is the whole lamp green?': 'Yes',
  'Is the lamp blue now?': 'Yes',
  'Did the sweep look smooth?': 'Yes',
  'How many red blocks lit up, one after another?': '7',
  'Did a new part of the lamp light up just now?': 'Yes',
  'Is the whole lamp red now?': 'Yes',
  'Where is the red block?': 'At the bottom',
  'Did the top part dim for a moment?': 'Yes',
  'Is a rainbow moving on the lamp?': 'Yes',
  'Did a different moving scene start?': 'Yes',
  'Clap or play music. Does the lamp react?': 'Yes',
  'Is the lamp showing a rainbow in seven stripes?': 'Yes',
  'How many red and blue stripes do you see?': '14',
  'One block is red, the rest blue. Where is the red block?': 'At the bottom',
  'Did that sweep look perfectly smooth?': 'Yes',
};

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new Error('aborted'));
    }
    signal.addEventListener('abort', onAbort);
  });
}

function never(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) reject(new Error('aborted'));
    else signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
}

interface Harness {
  lamp?: FakeLampOptions;
  profile?: typeof H8076_PROFILE;
  answers?: Record<string, string>;
  confirm?: boolean | 'HANG';
  caps?: Partial<LampCapabilities>;
  probes?: LampLabProbeId[];
}

function start(h: Harness = {}) {
  const fake = fakeLamp(h.lamp);
  const answers = { ...HAPPY_ANSWERS, ...h.answers };
  const asked: LabQuestion[] = [];
  const frames: (Frame | null)[] = [];
  const looks: Frame[] = [];
  const progress: LabProgress[] = [];
  const deps: LampLabDeps = {
    client: fake.client,
    ip: IP,
    profile: h.profile ?? H8076_PROFILE,
    caps: { ...DEFAULT_CAPABILITIES, kelvin: { ...DEFAULT_CAPABILITIES.kelvin }, ...h.caps },
    now: () => Date.now(),
    sleep,
    ask: (q, signal) => {
      asked.push(q);
      const answer = answers[q.text];
      if (answer === undefined) throw new Error(`no scripted answer for: ${q.text}`);
      if (answer === 'HANG') return never(signal);
      const i = q.answers.indexOf(answer);
      if (i < 0) throw new Error(`answer ${answer} is not offered by: ${q.text}`);
      return sleep(50, signal).then(() => i);
    },
    confirm: (_text, signal) => {
      const answer = h.confirm ?? true;
      return answer === 'HANG' ? never(signal) : sleep(50, signal).then(() => answer);
    },
    onFrame: (f) => {
      frames.push(f);
    },
    onLook: (f) => {
      looks.push(f);
    },
    vector: vecBytes,
  };
  const run = startLampLab(deps, h.probes);
  run.subscribe((p) => progress.push(p));
  return { run, deps, asked, frames, looks, progress, ...fake };
}

/** Advances fake time until the run's result settles (at most `maxMs`). */
async function finish(run: LampLabRun, maxMs = 400_000): Promise<Awaited<LampLabRun['result']>> {
  let settled = false;
  let value: Awaited<LampLabRun['result']> = null;
  void run.result.then((v) => {
    settled = true;
    value = v;
  });
  for (let t = 0; t < maxMs && !settled; t += 250) await jest.advanceTimersByTimeAsync(250);
  if (!settled) throw new Error('the run did not finish');
  return value;
}

const ptReals = (sent: Sent[]) => sent.filter((s) => s.kind === 'send' && s.d.cmd === 'ptReal');
const commands = (s: Sent): string[] => s.d.data.command as string[];
const probeOf = (probes: LampLabProbeResult[], id: LampLabProbeId): LampLabProbeResult => {
  const p = probes.find((x) => x.id === id);
  if (!p) throw new Error(`probe ${id} missing`);
  return p;
};

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

// ---------------------------------------------------------------------------
// Constants and copy
// ---------------------------------------------------------------------------

describe('constants and copy', () => {
  it('LAB_ORDER has the seven ids; LAB_COPY.rows has a title for each; no copy string contains an emoji', () => {
    expect(LAB_ORDER).toEqual(['latency', 'color', 'white', 'frameRate', 'segments', 'scenes', 'streaming']);
    for (const id of LAB_ORDER) expect(LAB_COPY.rows[id].title.length).toBeGreaterThan(0);
    expect(LAB_COPY.rows.frameRate.subtitle).toBe('Govee app: ~15 fps');
    const strings: string[] = [LAB_COPY.confirmStreaming, LAB_COPY.webOnly, LAB_COPY.footer];
    for (const row of Object.values(LAB_COPY.rows)) strings.push(row.title, row.subtitle ?? '');
    for (const q of Object.values(LAB_COPY.questions)) strings.push(q.text, ...q.answers);
    for (const s of strings) for (const ch of s) expect(ch.codePointAt(0)!).toBeLessThanOrEqual(0x2bff);
    expect(LAB_RATES_HZ).toEqual([10, 20, 30, 45, 60]);
    expect(LAB_SILENCE_LIMIT).toBe(3);
    expect(LAB_TIMING).toEqual({ runPerRateMs: 5000, razerPerRateMs: 3000, readTimeoutMs: 1000, settleMs: 400, questionTimeoutMs: 120_000, probeBudgetMs: 60_000, stallShare: 0.05 });
    expect(LAB_SWEEP_PROGRAM.layers[0]).toMatchObject({ effect: 'gradient', colors: ['#ff3040', '#ff8c3c', '#fff4e0', '#ff3040'], speed: 10, direction: 'up' });
    expect(LAB_SWEEP_PROGRAM.brightness).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// latency
// ---------------------------------------------------------------------------

describe('latency', () => {
  it('sends 5 devStatus 200 ms apart and reports the median of the scripted delays', async () => {
    const h = start({ probes: ['latency'], lamp: { replyDelaysMs: [30, 50, 40, 90, 60] } });
    const result = await finish(h.run);
    const reads = h.sent.filter((s) => s.kind === 'request' && s.d.cmd === 'devStatus');
    expect(reads).toHaveLength(5);
    for (let i = 1; i < reads.length; i++) expect(reads[i].at - reads[i - 1].at).toBe(200);
    expect(reads[0].d).toEqual({ cmd: 'devStatus', data: {} });
    expect(h.client.probe).toHaveBeenCalledWith(IP);
    const latency = probeOf(result!.probes, 'latency');
    expect(latency.status).toBe('ok');
    expect(latency.data.medianMs).toBe(50);
    expect(latency.data.replies).toBe(5);
    expect(latency.summary).toBe('50 ms round trip');
    expect(result!.sku).toBe('H8076');
    expect(result!.firmware).toEqual({ bleVersionHard: '3.01.01', bleVersionSoft: '1.02.03', wifiVersionHard: '1.00.10', wifiVersionSoft: '1.02.05' });
  });

  it('2 replies -> fail "No reply from the lamp", result null and no later probe sent', async () => {
    const h = start();
    let n = 0;
    (h.client.request as jest.Mock).mockImplementation((_ip: string, d: LanDatagram, timeoutMs: number) => {
      h.sent.push({ d, o: {}, at: Date.now(), kind: 'request' });
      n++;
      return new Promise<LanDatagram | null>((resolve) => {
        if (n <= 2) setTimeout(() => resolve({ cmd: 'devStatus', data: { onOff: 1, brightness: 60, color: INITIAL, colorTemInKelvin: 0 } }), 10);
        else setTimeout(() => resolve(null), timeoutMs);
      });
    });
    const result = await finish(h.run);
    expect(result).toBeNull();
    const done = h.run.progress().done;
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ id: 'latency', status: 'fail', summary: 'No reply from the lamp' });
    expect(done[0].data.replies).toBe(2);
    expect(h.sent.filter((s) => s.kind === 'send')).toHaveLength(0);
    expect(h.run.progress().running).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// color
// ---------------------------------------------------------------------------

describe('color', () => {
  it('brightness 1, colorwc red, turn 0/1 and devStatus polls; wakeMs rounds the first on reading up to 100', async () => {
    const h = start({ probes: ['latency', 'color'], lamp: { wakeAfterMs: 350 } });
    const result = await finish(h.run);
    const sends = h.sent.filter((s) => s.kind === 'send').map((s) => s.d);
    expect(sends[0]).toEqual({ cmd: 'brightness', data: { value: 1 } });
    expect(toHex(encodeLan(sends[1]))).toBe(vecHex('lan.datagram.colorwc.red'));
    expect(sends[2]).toEqual({ cmd: 'turn', data: { value: 0 } });
    expect(sends[3]).toEqual({ cmd: 'turn', data: { value: 1 } });
    const turnOff = h.sent.find((s) => s.kind === 'send' && s.d.cmd === 'turn' && s.d.data.value === 0)!;
    const turnOn = h.sent.find((s) => s.kind === 'send' && s.d.cmd === 'turn' && s.d.data.value === 1)!;
    expect(turnOn.at - turnOff.at).toBe(1500);
    expect(turnOn.o.pacing).toEqual({ afterTurnOnMs: 0 });
    const polls = h.sent.filter((s) => s.kind === 'request' && s.at >= turnOn.at && s.d.cmd === 'devStatus');
    expect(polls.length).toBeGreaterThanOrEqual(4);
    for (const p of polls) expect((h.client.request as jest.Mock).mock.calls.find((c) => c[1] === p.d)?.[2]).toBe(300);
    const color = probeOf(result!.probes, 'color');
    expect(color.status).toBe('ok');
    expect(color.data).toMatchObject({ minBrightness: 1, colorEcho: true, wakeMs: 400 });
    expect(color.summary).toBe('16.7M colours · min 1%');
    // the probe leaves brightness at 100; the restore then brings back the first reading (60)
    expect(sends.filter((d) => d.cmd === 'brightness').map((d) => d.data.value)).toEqual([1, 100, 60]);
  });

  it('warns "Lamp does not report state" when the reads go silent; unmeasured values are null and never saved', async () => {
    const h = start({ probes: ['latency', 'color'], caps: { minBrightness: 3, wakeMs: 700 } });
    h.run.subscribe((p) => {
      if (p.probe === 'color' && p.step === 'Lowest brightness') h.lamp.silentDevStatusCount = 2;
    });
    const result = await finish(h.run);
    const color = probeOf(result!.probes, 'color');
    expect(color.status).toBe('warn');
    expect(color.summary).toBe('Lamp does not report state');
    expect(color.data).toEqual({ minBrightness: null, colorEcho: false, wakeMs: 400 });
    expect(result!.capabilities.minBrightness).toBe(3);
    expect(result!.capabilities.wakeMs).toBe(400);
  });

  it('wake polls all silent -> wakeMs null, the stored wakeMs is kept', async () => {
    const h = start({ probes: ['latency', 'color'], caps: { wakeMs: 700 } });
    h.run.subscribe((p) => {
      if (p.step === 'Wake-up time') h.lamp.silentDevStatus = true;
      if (p.probe !== 'color') h.lamp.silentDevStatus = false;
    });
    const result = await finish(h.run);
    expect(result).toBeNull(); // LAB_SILENCE_LIMIT unanswered polls: the lamp is gone
  });
});

// ---------------------------------------------------------------------------
// white
// ---------------------------------------------------------------------------

describe('white', () => {
  it('2000 reads 2700 -> min 2700; 9000 reads 6500 -> max 6500 -> "2700–6500 K"', async () => {
    const h = start({ probes: ['latency', 'white'], lamp: { kelvinEcho: (k) => Math.min(6500, Math.max(2700, k)) } });
    const result = await finish(h.run);
    const whites = h.sent.filter((s) => s.kind === 'send' && s.d.cmd === 'colorwc' && (s.d.data.colorTemInKelvin as number) > 0).map((s) => s.d.data.colorTemInKelvin);
    expect(whites).toEqual([4000, 2000, 4000, 9000]);
    const anchor = h.sent.find((s) => s.kind === 'send' && s.d.cmd === 'colorwc')!;
    expect(toHex(encodeLan(anchor.d))).toBe(vecHex('lan.datagram.colorwc.white4000'));
    const reads = h.sent.filter((s) => s.kind === 'request' && s.at > anchor.at);
    expect(reads).toHaveLength(3);
    expect(reads[0].at - anchor.at).toBe(LAB_TIMING.settleMs);
    const white = probeOf(result!.probes, 'white');
    expect(white.status).toBe('ok');
    expect(white.data).toEqual({ kelvinEcho: true, min: 2700, max: 6500 });
    expect(white.summary).toBe('2700–6500 K');
  });

  it('anchor reads 0 -> warn "White range not reported", kelvinEcho false, defaults kept', async () => {
    const h = start({ probes: ['latency', 'white'], lamp: { kelvinEcho: () => 0 } });
    const result = await finish(h.run);
    const white = probeOf(result!.probes, 'white');
    expect(white.status).toBe('warn');
    expect(white.summary).toBe('White range not reported');
    expect(white.data).toEqual({ kelvinEcho: false, min: 2200, max: 6500 });
    expect(result!.capabilities.kelvin).toEqual({ min: 2200, max: 6500 });
  });
});

// ---------------------------------------------------------------------------
// frameRate
// ---------------------------------------------------------------------------

describe('frameRate', () => {
  it('gate No then No after priming -> lanPtReal unlikely, fail; segments and scenes fail too; streaming still runs', async () => {
    const h = start({ answers: { 'Is the whole lamp green?': 'No' } });
    const result = await finish(h.run);
    const fr = probeOf(result!.probes, 'frameRate');
    expect(fr.status).toBe('fail');
    expect(fr.summary).toBe('Needs Wi-Fi frames');
    expect(fr.detail).toBe('The lamp did not take the green test frame. These features use the Govee cloud instead.');
    expect(fr.data.lanPtReal).toBe('unlikely');
    // the gate: green alone, then priming red seg0..6 one datagram each 50 ms apart, then green again
    const pts = ptReals(h.sent);
    expect(commands(pts[0])).toEqual([vecBase64('frame.color.green.all7')]);
    for (let i = 0; i < 7; i++) {
      expect(commands(pts[1 + i])).toEqual([vecBase64(`frame.color.red.seg${i}`)]);
      if (i > 0) expect(pts[1 + i].at - pts[i].at).toBe(50);
    }
    expect(commands(pts[8])).toEqual([vecBase64('frame.color.green.all7')]);
    expect(pts).toHaveLength(9); // no rates, no segment or scene frames
    expect(h.asked.filter((q) => q.text === 'Is the whole lamp green?')).toHaveLength(2);
    for (const id of ['segments', 'scenes'] as const) {
      expect(probeOf(result!.probes, id)).toMatchObject({ status: 'fail', summary: 'Needs Wi-Fi frames' });
    }
    expect(probeOf(result!.probes, 'streaming').status).toBe('ok');
    expect(h.sent.some((s) => s.d.cmd === 'razer')).toBe(true);
    expect(result!.capabilities.lanPtReal).toBe('unlikely');
  });

  it('gate Yes, lock "No, still red" -> colorwcLocksPtReal confirmed; blue Yes -> unlikely', async () => {
    const h1 = start({ probes: ['latency', 'frameRate'], answers: { 'Is the lamp blue now?': 'No, still red' } });
    const r1 = await finish(h1.run);
    const fr1 = probeOf(r1!.probes, 'frameRate');
    expect(fr1.data.lanPtReal).toBe('confirmed');
    expect(fr1.data.colorwcLocksPtReal).toBe('confirmed');
    // L10: colorwc red, 600 ms, blue all
    const red = h1.sent.find((s) => s.kind === 'send' && s.d.cmd === 'colorwc')!;
    const blue = ptReals(h1.sent).find((s) => commands(s)[0] === vecBase64('frame.color.blue.all7'))!;
    expect(blue.at - red.at).toBe(600);
    expect(r1!.capabilities.colorwcLocksPtReal).toBe('confirmed');

    const h2 = start({ probes: ['latency', 'frameRate'] });
    const r2 = await finish(h2.run);
    expect(probeOf(r2!.probes, 'frameRate').data.colorwcLocksPtReal).toBe('unlikely');
  });

  it('datagrams at 10 Hz are 100 ms apart; the queue floor is half a period (50 at 10 Hz, never below 16); 5 s per rate; 60 fps · no drops', async () => {
    const h = start({ probes: ['latency', 'frameRate'] });
    const result = await finish(h.run);
    // the timer keeps the rate; the floor only stops a burst, so a late tick is sent and not queued behind a full period
    const paced = (gap: number) => ptReals(h.sent).filter((s) => s.o.pacing?.ptRealGapMs === gap);
    const at10 = paced(50);
    expect(at10).toHaveLength(50);
    for (let i = 1; i < at10.length; i++) expect(at10[i].at - at10[i - 1].at).toBe(100);
    expect(at10[at10.length - 1].at - at10[0].at).toBe(4900);
    expect(paced(25)).toHaveLength(20 * 5);
    expect(paced(17)).toHaveLength(30 * 5);
    expect(paced(16)).toHaveLength(45 * 5 + 300 + 180); // 45 and 60 Hz share the 16 ms floor; 60 runs 5 s plus the 3 s replay
    expect(ptReals(h.sent).some((s) => (s.o.pacing?.ptRealGapMs ?? 16) < 16)).toBe(false);
    const fr = probeOf(result!.probes, 'frameRate');
    expect(fr.status).toBe('ok');
    expect(fr.summary).toBe('60 fps · no drops');
    expect(fr.data).toMatchObject({ maxFrameHz: 60, lanPtReal: 'confirmed', 'hz10.sent': 50, 'hz10.skipped': 0, 'hz10.late': 0, 'hz10.readOk': true, 'hz60.sent': 300 });
    expect(result!.capabilities.maxFrameHz).toBe(60);
    // after each rate: devStatus read(s) with the 1000 ms timeout
    const reads = (h.client.request as jest.Mock).mock.calls.filter((c) => c[1].cmd === 'devStatus' && c[2] === 1000);
    expect(reads.length).toBeGreaterThanOrEqual(5 + 5);
  });

  it('a devStatus silence at 45 that ends once the lamp is idle -> maxFrameHz 30 and warn "30 fps · drops above"', async () => {
    const h = start({ probes: ['latency', 'frameRate'] });
    const steps: string[] = [];
    h.run.subscribe((p) => {
      steps.push(p.step);
      if (p.step === 'Streaming at 45 fps') h.lamp.silentDevStatus = true;
      if (p.step === 'Checking the lamp') h.lamp.silentDevStatus = false;
    });
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    expect(steps).toContain('Checking the lamp');
    const fr = probeOf(result!.probes, 'frameRate');
    expect(fr.status).toBe('warn');
    expect(fr.summary).toBe('30 fps · drops above');
    expect(fr.data).toMatchObject({ maxFrameHz: 30, 'hz45.readOk': false });
    expect(fr.data['hz60.sent']).toBeUndefined(); // stopped climbing at the first stalled rate
    expect(result!.capabilities.maxFrameHz).toBe(30);
  });

  it('late receipts above the period stall a rate; smooth No steps down one rate', async () => {
    const h = start({ probes: ['latency', 'frameRate'], answers: { 'Did the sweep look smooth?': 'No' } });
    h.run.subscribe((p) => {
      if (p.step === 'Streaming at 45 fps') h.lamp.queuedMs = 30; // > 22 ms period: every datagram is late
      if (p.step === 'Reading back at 45 fps') h.lamp.queuedMs = 0;
    });
    const result = await finish(h.run);
    const fr = probeOf(result!.probes, 'frameRate');
    expect(fr.data['hz45.late']).toBe(225);
    expect(fr.data['hz45.readOk']).toBe(true);
    expect(fr.data.maxFrameHz).toBe(20);
    expect(fr.status).toBe('warn');
    expect(fr.summary).toBe('20 fps · drops above');
  });

  it('skips a tick while the client has a datagram pending', async () => {
    const h = start({ probes: ['latency', 'frameRate'] });
    let pendingDuring10 = false;
    h.run.subscribe((p) => {
      pendingDuring10 = p.step === 'Streaming at 10 fps';
    });
    h.deps.client.pending = () => (pendingDuring10 ? 1 : 0);
    const result = await finish(h.run);
    const fr = probeOf(result!.probes, 'frameRate');
    expect(fr.data['hz10.skipped']).toBe(50);
    expect(fr.data['hz10.sent']).toBe(0);
    // 10 Hz stalled: nothing is clean, so no ceiling is measured, nothing replayed and the stored ceiling stays
    expect(fr.data.maxFrameHz).toBeUndefined();
    expect(fr.data['hz20.sent']).toBeUndefined();
    expect(fr.status).toBe('warn');
    // the phone's own queue, not the lamp: the row says so and the ceiling is left alone
    expect(fr.summary).toBe('Phone was late at 10 fps');
    expect(fr.detail).toContain('50 of 50 frames late');
    expect(fr.data['hz10.stall']).toBe('phone');
    expect(h.asked.some((q) => q.text === 'Did the sweep look smooth?')).toBe(false);
    expect(fr.data.lanPtReal).toBe('confirmed');
    expect(result!.capabilities.maxFrameHz).toBe(DEFAULT_CAPABILITIES.maxFrameHz);
    expect(result!.capabilities.lanPtReal).toBe('confirmed');
  });

  it('a lamp that goes quiet after the 10 fps stream fell behind itself: the row says so and the ceiling drops to 5', async () => {
    const h = start({ probes: ['latency', 'frameRate'] });
    h.run.subscribe((p) => {
      if (p.step === 'Streaming at 10 fps') h.lamp.silentDevStatus = true;
      if (p.step === 'Checking the lamp') h.lamp.silentDevStatus = false;
    });
    const result = await finish(h.run);
    const fr = probeOf(result!.probes, 'frameRate');
    expect(fr.status).toBe('warn');
    expect(fr.summary).toBe('Lamp falls behind at 10 fps');
    expect(fr.data).toMatchObject({ 'hz10.sent': 50, 'hz10.skipped': 0, 'hz10.late': 0, 'hz10.readOk': false, 'hz10.stall': 'lamp', maxFrameHz: 5 });
    expect(h.asked.some((q) => q.text === 'Did the sweep look smooth?')).toBe(false);
    expect(result!.capabilities.maxFrameHz).toBe(5);
  });

  it('every ptReal datagram holds at most 7 frames, each a valid segColor for the profile mask; onFrame gets the frames', async () => {
    const h = start({ probes: ['latency', 'frameRate'] });
    await finish(h.run);
    const rateFrames = ptReals(h.sent).filter((s) => s.o.pacing?.ptRealGapMs !== undefined);
    expect(rateFrames.length).toBeGreaterThan(0);
    for (const s of rateFrames) {
      const cmds = commands(s);
      expect(cmds.length).toBeGreaterThanOrEqual(1);
      expect(cmds.length).toBeLessThanOrEqual(7);
      for (const b64 of cmds) {
        const f = fromBase64(b64);
        expect(f).toHaveLength(20);
        expect(Array.from(f.subarray(0, 4))).toEqual([0x33, 0x05, 0x15, 0x01]);
        expect(f[12] & ~0x7f).toBe(0); // only bits below profile.segments
        expect(f[13]).toBe(0);
        let x = 0;
        for (let i = 0; i < 19; i++) x ^= f[i];
        expect(f[19]).toBe(x);
      }
    }
    const rendered = h.frames.filter((f): f is Frame => f !== null);
    expect(rendered.length).toBeGreaterThanOrEqual(rateFrames.length);
    for (const f of rendered) expect(f.colors).toHaveLength(7);
    expect(h.frames[h.frames.length - 1]).toBeNull(); // the hero is released at the end
  });
});

// ---------------------------------------------------------------------------
// segments
// ---------------------------------------------------------------------------

describe('segments', () => {
  it('7 red probes 700 ms apart from black; bit7 + fullRed Yes -> 14 addressable; order bottom; dim Yes', async () => {
    const h = start({ probes: ['latency', 'frameRate', 'segments'] });
    const result = await finish(h.run);
    const pts = ptReals(h.sent);
    const black = pts.findIndex((s) => commands(s)[0] === vecBase64('frame.color.black.all7') && s.o.pacing === undefined);
    expect(black).toBeGreaterThan(0);
    const seq = pts.slice(black);
    for (let i = 0; i < 7; i++) {
      expect(commands(seq[1 + i])).toEqual([vecBase64(`frame.color.red.seg${i}`)]);
      expect(seq[1 + i].at - seq[i].at).toBe(700);
    }
    expect(commands(seq[8])).toEqual([vecBase64('frame.color.black.all7')]);
    expect(commands(seq[9])).toEqual([vecBase64('frame.color.red.seg7probe')]);
    // black on 0-6 and red on 7-13 in one datagram
    expect(commands(seq[10])).toHaveLength(2);
    expect(commands(seq[10])[0]).toBe(vecBase64('frame.color.black.all7'));
    const red7to13 = fromBase64(commands(seq[10])[1]);
    expect(Array.from(red7to13.subarray(0, 7))).toEqual([0x33, 0x05, 0x15, 0x01, 0xff, 0, 0]);
    expect([red7to13[12], red7to13[13]]).toEqual([0x80, 0x3f]);
    expect(commands(seq[11])).toEqual([vecBase64('seq.order_test.1of2'), vecBase64('seq.order_test.2of2')]);
    expect(commands(seq[12])).toEqual([vecBase64('frame.color.red.all7')]);
    const dim = fromBase64(commands(seq[13])[0]);
    expect(Array.from(dim.subarray(0, 7))).toEqual([0x33, 0x05, 0x15, 0x02, 30, 0x70, 0x00]);
    const dimAsk = h.asked.find((q) => q.text === 'Did the top part dim for a moment?');
    expect(dimAsk).toBeDefined();
    const restoreLevel = fromBase64(commands(seq[14])[0]);
    expect(Array.from(restoreLevel.subarray(0, 7))).toEqual([0x33, 0x05, 0x15, 0x02, 100, 0x7f, 0x00]);
    const seg = probeOf(result!.probes, 'segments');
    expect(seg.status).toBe('ok');
    expect(seg.summary).toBe('14 addressable · 7 pairs');
    expect(seg.data).toMatchObject({ blocks: 7, segments: 14, segmentOrder: 'bottom-to-top', segmentBrightnessLan: 'confirmed' });
    expect(result!.capabilities.segments).toBe(14);
  });

  it('bit7 No -> 7 segments; order "At the top" -> top-to-bottom; dim No -> warn and segmentBrightnessLan unlikely', async () => {
    const h = start({
      probes: ['latency', 'frameRate', 'segments'],
      answers: { 'Did a new part of the lamp light up just now?': 'No', 'Where is the red block?': 'At the top', 'Did the top part dim for a moment?': 'No' },
    });
    const result = await finish(h.run);
    const seg = probeOf(result!.probes, 'segments');
    expect(h.asked.some((q) => q.text === 'Is the whole lamp red now?')).toBe(false);
    expect(seg.status).toBe('warn');
    expect(seg.summary).toBe('7 segments · top first');
    expect(seg.data).toMatchObject({ segments: 7, segmentOrder: 'top-to-bottom', segmentBrightnessLan: 'unlikely' });
    expect(result!.capabilities).toMatchObject({ segments: 7, segmentOrder: 'top-to-bottom', segmentBrightnessLan: 'unlikely' });
  });

  it('blocks Fewer -> warn', async () => {
    const h = start({ probes: ['latency', 'frameRate', 'segments'], answers: { 'How many red blocks lit up, one after another?': 'Fewer' } });
    const result = await finish(h.run);
    const seg = probeOf(result!.probes, 'segments');
    expect(seg.status).toBe('warn');
    expect(seg.data.blocks).toBe('fewer');
  });
});

// ---------------------------------------------------------------------------
// scenes
// ---------------------------------------------------------------------------

describe('scenes', () => {
  it('rainbow frame, study datagram equals the vector, music frame equals the vector; all Yes -> "9 scenes · 6 modes"', async () => {
    const h = start({ probes: ['latency', 'frameRate', 'scenes'] });
    const result = await finish(h.run);
    const pts = ptReals(h.sent);
    const rainbow = pts.findIndex((s) => commands(s)[0] === vecBase64('frame.scene.rainbow.22'));
    expect(rainbow).toBeGreaterThan(0);
    expect(toHex(encodeLan(pts[rainbow + 1].d))).toBe(vecHex('lan.datagram.ptReal.study_2461'));
    expect(commands(pts[rainbow + 2])).toEqual([vecBase64('frame.music.rhythm_dynamic.auto.s99')]);
    expect(commands(pts[rainbow + 3])).toEqual([vecBase64('frame.color.red.all7')]);
    const sc = probeOf(result!.probes, 'scenes');
    expect(sc.status).toBe('ok');
    expect(sc.summary).toBe('9 scenes · 6 modes');
    expect(sc.data).toEqual({ firmwareScenes: 'confirmed', libraryScenes: 'confirmed', musicLan: 'confirmed' });
  });

  it('study No -> warn "9 scenes · 101 library" naming it; music Skip leaves the stored musicLan alone', async () => {
    const h = start({
      probes: ['latency', 'frameRate', 'scenes'],
      answers: { 'Did a different moving scene start?': 'No', 'Clap or play music. Does the lamp react?': 'Skip' },
      caps: { musicLan: 'confirmed' },
    });
    const result = await finish(h.run);
    const sc = probeOf(result!.probes, 'scenes');
    expect(sc.status).toBe('warn');
    expect(sc.summary).toBe('9 scenes · 101 library');
    expect(sc.detail).toContain('Study');
    expect(sc.data).toEqual({ firmwareScenes: 'confirmed', libraryScenes: 'unlikely', musicLan: null });
    expect(result!.capabilities.musicLan).toBe('confirmed');
    expect(result!.capabilities.libraryScenes).toBe('unlikely');
  });
});

// ---------------------------------------------------------------------------
// streaming
// ---------------------------------------------------------------------------

describe('streaming', () => {
  it('confirm false -> skipped "Not tested", nothing sent', async () => {
    const h = start({ probes: ['latency', 'streaming'], confirm: false });
    const result = await finish(h.run);
    const st = probeOf(result!.probes, 'streaming');
    expect(st).toMatchObject({ status: 'skipped', summary: 'Not tested' });
    expect(h.sent.filter((s) => s.kind === 'send' && s.d.cmd !== 'brightness' && s.d.cmd !== 'colorwc' && s.d.cmd !== 'turn')).toHaveLength(0);
    expect(result!.capabilities.razer).toBe('unknown');
  });

  it('confirm true -> status, arm, 500 ms, zones7, status, zones14 on Yes, disarm last; "14" -> icCount 14', async () => {
    const h = start({ probes: ['latency', 'frameRate', 'streaming'] });
    const result = await finish(h.run);
    const razers = h.sent.filter((s) => s.d.cmd === 'razer');
    expect(razers.slice(0, 3).map((s) => s.d.data.pt)).toEqual([vecBase64('razer.arm'), vecBase64('razer.b0.zones7_rainbow'), vecBase64('razer.b0.zones14_redblue')]);
    // zone order: zone 0 red, the other 13 blue
    expect(razers[3].d.data.pt).toBe(toBase64(razerColors([{ r: 255, g: 0, b: 0 }, ...Array.from({ length: 13 }, () => ({ r: 0, g: 0, b: 255 }))])));
    // the rate sweep: 3 s at 15, 20, 25 and 30 fps, then the 3 s replay at the best; one 14-zone B0 frame per tick
    const sweep = razers.slice(4, -1);
    expect(sweep).toHaveLength(45 + 60 + 75 + 90 + 90);
    for (const s of sweep) {
      const bytes = fromBase64(s.d.data.pt as string);
      expect([bytes[0], bytes[3], bytes[5], bytes.length]).toEqual([0xbb, 0xb0, 14, 4 + 2 + 42 + 1]);
    }
    expect(sweep.filter((s) => s.o.pacing?.razerGapMs === 25)).toHaveLength(60);
    expect(sweep.filter((s) => s.o.pacing?.razerGapMs === 17)).toHaveLength(90 + 90);
    expect(razers[razers.length - 1].d.data.pt).toBe(vecBase64('razer.disarm'));
    expect(toHex(encodeLan(razers[0].d))).toBe(vecHex('lan.datagram.razer.arm'));
    expect(razers[1].at - razers[0].at).toBe(500);
    const statuses = h.sent.filter((s) => s.kind === 'request' && s.d.cmd === 'status');
    expect(statuses).toHaveLength(2);
    expect(statuses[0].at).toBeLessThan(razers[0].at);
    const order = h.sent.map((s) => s);
    expect(order.indexOf(statuses[1])).toBeGreaterThan(order.indexOf(razers[1]));
    expect(order.indexOf(statuses[1])).toBeLessThan(order.indexOf(razers[2]));
    // the red frame that leaves the mode comes after the disarm
    const redAfter = ptReals(h.sent).filter((s) => s.at >= razers[razers.length - 1].at && commands(s)[0] === vecBase64('frame.color.red.all7'));
    expect(redAfter).toHaveLength(1);
    const st = probeOf(result!.probes, 'streaming');
    expect(st.status).toBe('ok');
    expect(st.summary).toBe('Streaming: yes · 14 zones · 30 fps');
    expect(st.data).toMatchObject({ razer: 'confirmed', icCount: 14, armedRead: true, razerOrder: 'bottom-to-top', razerMaxHz: 30, 'razer30.sent': 90, 'razer30.skipped': 0, 'razer30.late': 0 });
    expect(result!.capabilities).toMatchObject({ razer: 'confirmed', icCount: 14, razerMaxHz: 30, razerOrder: 'bottom-to-top' });
  });

  it('the eye rules the rate: "stuttered" steps down a rate and replays until it looks smooth; red at the top flips the zones', async () => {
    let asks = 0;
    const h = start({ probes: ['latency', 'streaming'], answers: { 'One block is red, the rest blue. Where is the red block?': 'At the top' } });
    const ask = h.deps.ask;
    h.deps.ask = (q, signal) => {
      if (q.text !== 'Did that sweep look perfectly smooth?') return ask(q, signal);
      h.asked.push(q);
      return Promise.resolve(++asks <= 2 ? 1 : 0); // 30 and 25 stutter, 20 is smooth
    };
    const result = await finish(h.run);
    const st = probeOf(result!.probes, 'streaming');
    expect(asks).toBe(3);
    expect(st.summary).toBe('Streaming: yes · 14 zones · 20 fps');
    expect(result!.capabilities).toMatchObject({ razerMaxHz: 20, razerOrder: 'top-to-bottom' });
  });

  it('a phone that cannot keep 25 fps stops the climb there: the replay starts at 20', async () => {
    const h = start({ probes: ['latency', 'streaming'] });
    h.run.subscribe((p) => {
      h.lamp.queuedMs = p.step === 'Streaming at 25 fps' ? 50 : 0; // above the 40 ms period: every frame is late
    });
    const result = await finish(h.run);
    const st = probeOf(result!.probes, 'streaming');
    expect(st.data).toMatchObject({ 'razer25.late': 75, razerMaxHz: 20 });
    expect(st.data['razer30.sent']).toBeUndefined();
  });

  it('stripes7 No and no armed flag -> "Streaming: not supported", razer unlikely, no zones14', async () => {
    const h = start({
      probes: ['latency', 'streaming'],
      answers: { 'Is the lamp showing a rainbow in seven stripes?': 'No' },
      lamp: { statusReplies: false },
    });
    const result = await finish(h.run);
    const razers = h.sent.filter((s) => s.d.cmd === 'razer').map((s) => s.d.data.pt);
    expect(razers).toEqual([vecBase64('razer.arm'), vecBase64('razer.b0.zones7_rainbow'), vecBase64('razer.disarm')]);
    const st = probeOf(result!.probes, 'streaming');
    expect(st.summary).toBe('Streaming: not supported');
    expect(st.data).toEqual({ razer: 'unlikely', icCount: null, armedRead: false });
  });
});

// ---------------------------------------------------------------------------
// Interruption (Review Focus 5)
// ---------------------------------------------------------------------------

describe('interruption', () => {
  it('stop() during frameRate: no further datagrams after 50 ms, razer never armed, result null, restore look sent', async () => {
    const h = start();
    let stopAt = 0;
    h.run.subscribe((p) => {
      if (p.step === 'Streaming at 20 fps' && stopAt === 0) {
        stopAt = Date.now() + 1000;
        setTimeout(() => h.run.stop(), 1000);
      }
    });
    const result = await finish(h.run);
    expect(result).toBeNull();
    expect(stopAt).toBeGreaterThan(0);
    expect(h.run.progress().running).toBe(false);
    const after = h.sent.filter((s) => s.at > stopAt + 50);
    expect(after).toHaveLength(0);
    const streamedAfterStop = h.sent.filter((s) => s.at > stopAt && s.d.cmd === 'ptReal');
    expect(streamedAfterStop).toHaveLength(0);
    expect(h.sent.some((s) => s.d.cmd === 'razer')).toBe(false);
    // restore: turn 1 (the lamp was on), the brightness and the colorwc of the first devStatus
    const restore = h.sent.filter((s) => s.kind === 'send' && s.at >= stopAt).map((s) => s.d);
    expect(restore).toEqual([
      { cmd: 'turn', data: { value: 1 } },
      { cmd: 'brightness', data: { value: 60 } },
      { cmd: 'colorwc', data: { color: INITIAL, colorTemInKelvin: 0 } },
    ]);
    expect(h.frames[h.frames.length - 1]).toBeNull();
    // nothing half-measured: the done list has only finished probes and frameRate is not among them
    expect(h.run.progress().done.map((p) => p.id)).toEqual(['latency', 'color', 'white']);
  });

  it('stop() while the dim question is open: segLevel(100, all) goes out before the restore', async () => {
    const h = start({ probes: ['latency', 'frameRate', 'segments'], answers: { 'Did the top part dim for a moment?': 'HANG' } });
    void finish(h.run, 60_000).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(40_000);
    expect(h.asked.some((q) => q.text === 'Did the top part dim for a moment?')).toBe(true);
    const before = h.sent.length;
    h.run.stop();
    await jest.advanceTimersByTimeAsync(100);
    expect(await h.run.result).toBeNull();
    const after = h.sent.slice(before).filter((s) => s.kind === 'send').map((s) => s.d);
    expect(after[0].cmd).toBe('ptReal');
    const level = fromBase64((after[0].data.command as string[])[0]);
    expect(Array.from(level.subarray(0, 7))).toEqual([0x33, 0x05, 0x15, 0x02, 100, 0x7f, 0x00]);
    expect(after.slice(1).map((d) => d.cmd)).toEqual(['turn', 'brightness', 'colorwc']);
  });

  it('a first brightness outside 1-100 (signed-byte read) restores 100 instead', async () => {
    const h = start({ probes: ['latency', 'color'] });
    h.lamp.brightness = -56;
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    const sends = h.sent.filter((s) => s.kind === 'send').map((s) => s.d);
    expect(sends[sends.length - 2]).toEqual({ cmd: 'brightness', data: { value: 100 } });
  });

  it('stop() during streaming after arm: razer.disarm is still sent', async () => {
    const h = start({ probes: ['latency', 'streaming'], answers: { 'Is the lamp showing a rainbow in seven stripes?': 'HANG' } });
    void finish(h.run, 20_000).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(12_000);
    expect(h.sent.some((s) => s.d.cmd === 'razer' && s.d.data.pt === vecBase64('razer.arm'))).toBe(true);
    expect(h.sent.some((s) => s.d.cmd === 'razer' && s.d.data.pt === vecBase64('razer.disarm'))).toBe(false);
    h.run.stop();
    await jest.advanceTimersByTimeAsync(100);
    expect(await h.run.result).toBeNull();
    const razers = h.sent.filter((s) => s.d.cmd === 'razer').map((s) => s.d.data.pt);
    expect(razers[razers.length - 1]).toBe(vecBase64('razer.disarm'));
    expect(h.lamp.armed).toBe(false);
  });

  it('a question not answered within 120 s counts as stop()', async () => {
    const h = start({ probes: ['latency', 'frameRate'], answers: { 'Is the whole lamp green?': 'HANG' } });
    const askedAt: number[] = [];
    const origAsk = h.deps.ask;
    h.deps.ask = (q, s) => {
      askedAt.push(Date.now());
      return origAsk(q, s);
    };
    const result = await finish(h.run);
    expect(result).toBeNull();
    expect(h.run.progress().running).toBe(false);
    const lastSend = h.sent[h.sent.length - 1];
    expect(lastSend.at - askedAt[0]).toBeLessThanOrEqual(LAB_TIMING.questionTimeoutMs + 100);
    expect(lastSend.at - askedAt[0]).toBeGreaterThanOrEqual(LAB_TIMING.questionTimeoutMs);
  });

  it('a lamp that goes silent after latency ends the run with null within 5 s of the last unanswered read', async () => {
    const h = start();
    h.run.subscribe((p) => {
      if (p.probe && p.probe !== 'latency') h.lamp.silentDevStatus = true;
    });
    let endedAt = 0;
    void h.run.result.then(() => {
      endedAt = Date.now();
    });
    const result = await finish(h.run);
    expect(result).toBeNull();
    const silentReads = h.sent.filter((s) => s.kind === 'request' && s.d.cmd === 'devStatus' && s.at > h.sent[5].at);
    expect(silentReads).toHaveLength(LAB_SILENCE_LIMIT);
    const lastRead = silentReads[silentReads.length - 1];
    expect(endedAt - lastRead.at).toBeLessThanOrEqual(LAB_TIMING.readTimeoutMs + 5000);
    expect(h.run.progress().done.map((p) => p.id)).toEqual(['latency']);
    expect(h.run.progress().step).toBe('Lamp stopped answering');
    // the restore still goes out
    const sends = h.sent.filter((s) => s.kind === 'send').map((s) => s.d.cmd);
    expect(sends.slice(-2)).toEqual(['brightness', 'colorwc']);
  });

  it('a lamp that goes silent mid-frameRate: result null, nothing saved, lamp restored', async () => {
    const h = start({ caps: { maxFrameHz: 25 } });
    h.run.subscribe((p) => {
      if (p.step === 'Streaming at 20 fps') h.lamp.silentDevStatus = true;
    });
    const result = await finish(h.run);
    expect(result).toBeNull();
    expect(h.run.progress().running).toBe(false);
    expect(h.run.progress().done.map((p) => p.id)).toEqual(['latency', 'color', 'white']);
    expect(h.sent.some((s) => s.d.cmd === 'razer')).toBe(false);
    expect(h.sent.filter((s) => s.kind === 'send').pop()!.d.cmd).toBe('colorwc');
  });

  it('a probe that never ends is cut at the 60 s budget and fails without ending the run', async () => {
    const h = start({ probes: ['latency', 'frameRate', 'streaming'] });
    // the rate-run frames never leave the client (the real client bounds a send at 5 s, this one does not)
    const sendMock = h.client.send as jest.Mock;
    h.run.subscribe((p) => {
      if (p.step === 'Streaming at 10 fps') {
        sendMock.mockImplementation((_ip: string, d: LanDatagram, o: SendOptions = {}) => {
          h.sent.push({ d, o, at: Date.now(), kind: 'send' });
          return d.cmd === 'ptReal' && o.pacing ? new Promise(() => undefined) : Promise.resolve({ queuedMs: 0 });
        });
      }
    });
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    const fr = probeOf(result!.probes, 'frameRate');
    expect(fr.status).toBe('fail');
    expect(fr.summary).toBe('Ran out of time');
    expect(probeOf(result!.probes, 'streaming').status).toBe('ok');
    expect(result!.capabilities.maxFrameHz).toBe(DEFAULT_CAPABILITIES.maxFrameHz);
  });
});

// ---------------------------------------------------------------------------
// mergeCapabilities and the whole run
// ---------------------------------------------------------------------------

describe('single-row runs (no latency probe)', () => {
  /** The gate open and the lock ruled out: the restore is the documented colorwc either way. */
  const CAPS = { lanPtReal: 'confirmed', colorwcLocksPtReal: 'unlikely' } as const;

  it('runOne(segments): one devStatus snapshot goes out before the first datagram and the first look is restored at the end', async () => {
    const t0 = Date.now();
    const h = start({ probes: ['segments'], caps: CAPS });
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    expect(result!.probes.map((p) => p.id)).toEqual(['segments']);
    expect(h.sent[0]).toMatchObject({ kind: 'request', d: { cmd: 'devStatus' } });
    expect(h.sent[0].at).toBe(t0);
    const sends = h.sent.filter((s) => s.kind === 'send').map((s) => s.d);
    expect(sends.slice(-3)).toEqual([
      { cmd: 'turn', data: { value: 1 } },
      { cmd: 'brightness', data: { value: 60 } },
      { cmd: 'colorwc', data: { color: INITIAL, colorTemInKelvin: 0 } },
    ]);
    expect(h.lamp.color).toEqual(INITIAL);
    expect(h.lamp.brightness).toBe(60);
  });

  it('Stop mid single-row run restores the first look too', async () => {
    const h = start({ probes: ['segments'], caps: CAPS, answers: { 'How many red blocks lit up, one after another?': 'HANG' } });
    void finish(h.run, 60_000).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(h.asked.some((q) => q.text === 'How many red blocks lit up, one after another?')).toBe(true);
    const before = h.sent.length;
    h.run.stop();
    await jest.advanceTimersByTimeAsync(100);
    expect(await h.run.result).toBeNull();
    const after = h.sent.slice(before).filter((s) => s.kind === 'send').map((s) => s.d);
    expect(after).toEqual([
      { cmd: 'turn', data: { value: 1 } },
      { cmd: 'brightness', data: { value: 60 } },
      { cmd: 'colorwc', data: { color: INITIAL, colorTemInKelvin: 0 } },
    ]);
  });

  it('an unanswered snapshot is bounded by readTimeoutMs, does not count towards the silence limit, and the run goes on', async () => {
    const t0 = Date.now();
    const h = start({ probes: ['color'], lamp: { silentDevStatusCount: 1 } });
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    expect(h.sent[0]).toMatchObject({ kind: 'request', d: { cmd: 'devStatus' } });
    expect(h.sent[1].at - t0).toBe(LAB_TIMING.readTimeoutMs);
    expect(h.run.progress().step).not.toBe('Lamp stopped answering');
  });

  it('a run that starts with latency takes no extra snapshot', async () => {
    const t0 = Date.now();
    const h = start({ probes: ['latency', 'color'] });
    await finish(h.run);
    const reads = h.sent.filter((s) => s.kind === 'request' && s.d.cmd === 'devStatus' && s.at - t0 < 1000);
    expect(reads).toHaveLength(5);
  });
});

describe('the restore and the colorwc lock (PROTOCOL.md §5.4, §10.2 L10)', () => {
  const ALL7 = [0, 1, 2, 3, 4, 5, 6];
  const tail = (h: ReturnType<typeof start>, n: number) => h.sent.filter((s) => s.kind === 'send').map((s) => s.d).slice(-n);

  it('gate confirmed and the lock not ruled out: the colour comes back as one whole-lamp ptReal segColor frame, never colorwc', async () => {
    const h = start({ probes: ['color'], caps: { lanPtReal: 'confirmed', colorwcLocksPtReal: 'unknown' } });
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    expect(tail(h, 3)).toEqual([
      { cmd: 'turn', data: { value: 1 } },
      { cmd: 'brightness', data: { value: 60 } },
      { cmd: 'ptReal', data: { command: [toBase64(segColor(INITIAL, ALL7))] } },
    ]);
  });

  it('gate confirmed and the lock confirmed by this very run: the restore is ptReal too', async () => {
    const h = start({ probes: ['latency', 'frameRate'], answers: { 'Is the lamp blue now?': 'No, still red' } });
    const result = await finish(h.run);
    expect(result!.capabilities).toMatchObject({ lanPtReal: 'confirmed', colorwcLocksPtReal: 'confirmed' });
    expect(tail(h, 1)).toEqual([{ cmd: 'ptReal', data: { command: [toBase64(segColor(INITIAL, ALL7))] } }]);
  });

  it('a white first look comes back as the ptReal white frame of its Kelvin', async () => {
    const h = start({ probes: ['latency', 'color'], caps: { lanPtReal: 'confirmed' } });
    h.lamp.kelvin = 4000; // before the first devStatus (the scan reply takes 20 ms)
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    expect(tail(h, 1)).toEqual([{ cmd: 'ptReal', data: { command: [toBase64(whiteFrame(4000, ALL7))] } }]);
  });

  it('the lock ruled out, or the gate not confirmed: the documented colorwc as before', async () => {
    const ruledOut = start({ probes: ['color'], caps: { lanPtReal: 'confirmed', colorwcLocksPtReal: 'unlikely' } });
    await finish(ruledOut.run);
    expect(tail(ruledOut, 1)).toEqual([{ cmd: 'colorwc', data: { color: INITIAL, colorTemInKelvin: 0 } }]);

    const gateUnknown = start({ probes: ['color'], caps: { lanPtReal: 'unknown', colorwcLocksPtReal: 'confirmed' } });
    await finish(gateUnknown.run);
    expect(tail(gateUnknown, 1)).toEqual([{ cmd: 'colorwc', data: { color: INITIAL, colorTemInKelvin: 0 } }]);

    const white = start({ probes: ['latency', 'color'], caps: { lanPtReal: 'confirmed', colorwcLocksPtReal: 'unlikely' } });
    white.lamp.kelvin = 3000;
    await finish(white.run);
    expect(tail(white, 1)).toEqual([{ cmd: 'colorwc', data: { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 3000 } }]);
  });
});

describe('mergeCapabilities', () => {
  const probe = (id: LampLabProbeId, status: LampLabProbeResult['status'], data: LampLabProbeResult['data']): LampLabProbeResult => ({
    id,
    status,
    summary: '',
    detail: '',
    data,
  });

  it('fail/skipped probes change nothing; a failed gate sets lanPtReal unlikely; measuredAt = at', () => {
    const prev: LampCapabilities = { ...DEFAULT_CAPABILITIES, kelvin: { min: 2200, max: 6500 }, maxFrameHz: 30, lanPtReal: 'confirmed' };
    const merged = mergeCapabilities(
      prev,
      [
        probe('color', 'fail', { minBrightness: 7, wakeMs: 300 }),
        probe('streaming', 'skipped', { razer: 'confirmed', icCount: 14 }),
        probe('frameRate', 'fail', { lanPtReal: 'unlikely', maxFrameHz: 60 }),
      ],
      1234,
    );
    expect(merged).toEqual({ ...prev, lanPtReal: 'unlikely', measuredAt: 1234 });
    expect(merged.kelvin).not.toBe(prev.kelvin);
  });

  it('copies ok/warn data: kelvin only when kelvinEcho, verdicts, numbers, segments, order, icCount', () => {
    const merged = mergeCapabilities(
      DEFAULT_CAPABILITIES,
      [
        probe('color', 'ok', { minBrightness: 3, wakeMs: 600, colorEcho: true }),
        probe('white', 'warn', { kelvinEcho: false, min: 2700, max: 6000 }),
        probe('frameRate', 'warn', { maxFrameHz: 45, lanPtReal: 'confirmed', colorwcLocksPtReal: 'unlikely' }),
        probe('segments', 'ok', { blocks: 7, segments: 14, segmentOrder: 'top-to-bottom', segmentBrightnessLan: 'confirmed' }),
        probe('scenes', 'warn', { firmwareScenes: 'confirmed', libraryScenes: 'unlikely', musicLan: 'unknown' }),
        probe('streaming', 'ok', { razer: 'confirmed', icCount: 7, armedRead: true, razerMaxHz: 45, razerOrder: 'top-to-bottom' }),
      ],
      99,
    );
    expect(merged).toEqual({
      maxFrameHz: 45,
      wakeMs: 600,
      segments: 14,
      segmentOrder: 'top-to-bottom',
      kelvin: { min: 2200, max: 6500 },
      minBrightness: 3,
      lanPtReal: 'confirmed',
      colorwcLocksPtReal: 'unlikely',
      segmentBrightnessLan: 'confirmed',
      firmwareScenes: 'confirmed',
      libraryScenes: 'unlikely',
      musicLan: 'unknown',
      razer: 'confirmed',
      icCount: 7,
      razerMaxHz: 45,
      razerOrder: 'top-to-bottom',
      measuredAt: 99,
    });
    const withKelvin = mergeCapabilities(DEFAULT_CAPABILITIES, [probe('white', 'ok', { kelvinEcho: true, min: 2700, max: 6000 })], 1);
    expect(withKelvin.kelvin).toEqual({ min: 2700, max: 6000 });
  });
});

describe('the full run', () => {
  it('yields LampLabResult with 7 probes, sku and firmware from the scan reply, capabilities.maxFrameHz 60', async () => {
    const h = start();
    const startedAt = Date.now();
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    expect(result!.probes.map((p) => p.id)).toEqual(LAB_ORDER);
    expect(result!.probes.every((p) => p.status === 'ok')).toBe(true);
    expect(result!.ip).toBe(IP);
    expect(result!.sku).toBe('H8076');
    expect(result!.firmware?.wifiVersionSoft).toBe('1.02.05');
    expect(result!.startedAt).toBe(startedAt);
    expect(result!.finishedAt).toBeGreaterThan(startedAt);
    expect(result!.capabilities).toMatchObject({
      maxFrameHz: 60,
      wakeMs: 400,
      minBrightness: 1,
      segments: 14,
      segmentOrder: 'bottom-to-top',
      lanPtReal: 'confirmed',
      colorwcLocksPtReal: 'unlikely',
      segmentBrightnessLan: 'confirmed',
      firmwareScenes: 'confirmed',
      libraryScenes: 'confirmed',
      musicLan: 'confirmed',
      razer: 'confirmed',
      icCount: 14,
      measuredAt: result!.finishedAt,
    });
    expect(result!.capabilities.kelvin).toEqual({ min: 2200, max: 6500 });
    // razer was disarmed and the lamp restored to its first look
    expect(h.lamp.armed).toBe(false);
    const sends = h.sent.filter((s) => s.kind === 'send').map((s) => s.d);
    const tail = sends.slice(-3);
    expect(tail).toEqual([
      { cmd: 'turn', data: { value: 1 } },
      { cmd: 'brightness', data: { value: 60 } },
      { cmd: 'colorwc', data: { color: INITIAL, colorTemInKelvin: 0 } },
    ]);
    expect(h.lamp.color).toEqual(INITIAL);
    expect(h.lamp.brightness).toBe(60);
    // every razer datagram is one of the four named vectors or a B0 colour frame (zone order, rate sweep); nothing else undocumented left
    const allowed = ['razer.arm', 'razer.disarm', 'razer.b0.zones7_rainbow', 'razer.b0.zones14_redblue'].map(vecBase64);
    for (const s of h.sent.filter((x) => x.d.cmd === 'razer')) {
      const bytes = fromBase64(s.d.data.pt as string);
      expect(allowed.includes(s.d.data.pt as string) || (bytes[0] === 0xbb && bytes[3] === 0xb0)).toBe(true);
    }
    const cmds = new Set(h.sent.map((s) => s.d.cmd));
    for (const c of cmds) expect(['turn', 'brightness', 'colorwc', 'devStatus', 'status', 'ptReal', 'razer']).toContain(c);
    expect(h.progress[h.progress.length - 1].running).toBe(false);
    // the run never calls `probe` for another ip or sends elsewhere
    for (const call of (h.client.send as jest.Mock).mock.calls) expect(call[0]).toBe(IP);
  });

  it('a 14-segment profile (a re-run after Lamp Lab stored 14) still sends the 7-segment datagrams, byte-equal', async () => {
    const base = start();
    const baseResult = await finish(base.run);
    const wide = start({ profile: { ...H8076_PROFILE, segments: 14 } });
    const wideResult = await finish(wide.run);
    expect(baseResult).not.toBeNull();
    expect(wideResult).not.toBeNull();
    const datagrams = (sent: Sent[]) => sent.filter((s) => s.kind === 'send').map((s) => toHex(encodeLan(s.d)));
    expect(datagrams(wide.sent)).toEqual(datagrams(base.sent));
    for (const s of ptReals(wide.sent)) expect(commands(s).length).toBeLessThanOrEqual(12); // Global Constraint
    for (const f of wide.frames) if (f) expect(f.colors).toHaveLength(7);
  });

  it('a lamp that was off is turned on for the probes and off again at the end', async () => {
    const h = start({ probes: ['latency', 'color'] });
    h.lamp.on = false;
    const result = await finish(h.run);
    expect(result).not.toBeNull();
    const sends = h.sent.filter((s) => s.kind === 'send').map((s) => s.d);
    expect(sends[sends.length - 1]).toEqual({ cmd: 'turn', data: { value: 0 } });
    expect(h.lamp.on).toBe(false);
  });
});

describe('the hero mirror (onLook)', () => {
  const RED = { r: 255, g: 0, b: 0 };
  const BLACK = { r: 0, g: 0, b: 0 };

  it('the colour probe: brightness 1, then red, dark while the lamp is off, back at 100 %', async () => {
    const h = start({ probes: ['latency', 'color'] });
    await finish(h.run);
    expect(h.looks[0]).toMatchObject({ brightness: 1 });
    const red = h.looks.find((l) => l.colors.every((c) => c.r === 255 && c.g === 0 && c.b === 0));
    expect(red).toMatchObject({ brightness: 1 });
    expect(red!.colors).toHaveLength(7);
    expect(h.looks.some((l) => l.colors.every((c) => c.r === 0 && c.g === 0 && c.b === 0))).toBe(true); // turn off
    expect(h.looks[h.looks.length - 1]).toEqual({ colors: Array(7).fill(RED), brightness: 100 });
  });

  it('the segments probe: black, then one more red block at a time from the bottom', async () => {
    const h = start({ probes: ['latency', 'frameRate', 'segments'] });
    await finish(h.run);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const one = h.looks.findIndex((l) => same(l.colors, [RED, ...Array(6).fill(BLACK)]));
    expect(one).toBeGreaterThan(0);
    expect(h.looks[one - 1]!.colors).toEqual(Array(7).fill(BLACK));
    for (let n = 1; n <= 7; n++) {
      expect(h.looks[one + n - 1]!.colors).toEqual([...Array(n).fill(RED), ...Array(7 - n).fill(BLACK)]);
    }
  });
});
