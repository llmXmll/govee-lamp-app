/** @jest-environment node */
import { createHubClient } from './client';
import type { HubMessage } from './protocol';

class FakeWS {
  static instances: FakeWS[] = [];
  static OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.instances.push(this);
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  recv(m: unknown) {
    this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
}

const welcome = (owner = false, people = 2): HubMessage =>
  ({
    t: 'welcome',
    you: { clientId: 'c1', owner },
    people,
    lamp: {},
    status: {},
    player: {},
    data: {},
    hubName: 'Mac',
  }) as unknown as HubMessage;

function setup(extra: Record<string, unknown> = {}) {
  FakeWS.instances = [];
  const client = createHubClient({
    url: 'ws://mac:8080/ws',
    name: () => 'Apurv',
    clientId: 'c1',
    WebSocketImpl: FakeWS as unknown as typeof WebSocket,
    ...extra,
  });
  return client;
}
const last = () => FakeWS.instances[FakeWS.instances.length - 1];

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('hub client', () => {
  it('sends hello on open, with the pair token when present', () => {
    const c = setup({ pairToken: () => 'tok' });
    c.connect();
    expect(last().url).toBe('ws://mac:8080/ws');
    last().open();
    expect(JSON.parse(last().sent[0])).toEqual({ t: 'hello', clientId: 'c1', name: 'Apurv', pairToken: 'tok' });
  });

  it('omits pairToken when there is none', () => {
    const c = setup({ pairToken: () => null });
    c.connect();
    last().open();
    expect(JSON.parse(last().sent[0])).toEqual({ t: 'hello', clientId: 'c1', name: 'Apurv' });
  });

  it('updates info from welcome and people', () => {
    const c = setup();
    const seen: boolean[] = [];
    c.subscribeInfo((i) => seen.push(i.connected));
    c.connect();
    last().open();
    last().recv(welcome(true, 3));
    expect(c.getInfo()).toEqual({ connected: true, everConnected: true, owner: true, people: 3, names: [], hubName: 'Mac' });
    last().recv({ t: 'people', count: 5 });
    expect(c.getInfo().people).toBe(5);
    last().recv({ t: 'people', count: 2, names: ['Apurv', 'Rahul'] });
    expect(c.getInfo()).toMatchObject({ people: 2, names: ['Apurv', 'Rahul'] });
    expect(seen).toContain(true);
  });

  it('resolves a call on the matching result and rejects on an error result', async () => {
    const c = setup();
    c.connect();
    last().open();
    last().recv(welcome());
    const p = c.call<number>('lamp.power', true);
    const sent = JSON.parse(last().sent[1]);
    expect(sent).toMatchObject({ t: 'call', method: 'lamp.power', args: [true] });
    last().recv({ t: 'result', id: sent.id, ok: true, value: 7 });
    await expect(p).resolves.toBe(7);
    const q = c.call('lamp.power', false);
    const s2 = JSON.parse(last().sent[2]);
    expect(s2.id).not.toBe(sent.id);
    last().recv({ t: 'result', id: s2.id, ok: false, error: 'nope' });
    await expect(q).rejects.toThrow('nope');
  });

  it('rejects at once when disconnected', async () => {
    const c = setup();
    await expect(c.call('lamp.power', true)).rejects.toThrow('Not connected to the lamp hub.');
    c.connect();
    await expect(c.call('lamp.power', true)).rejects.toThrow('Not connected to the lamp hub.');
  });

  it('rejects after 5 seconds without a result', async () => {
    const c = setup();
    c.connect();
    last().open();
    last().recv(welcome());
    const p = c.call('lamp.power', true);
    const assertion = expect(p).rejects.toThrow('The lamp hub did not answer.');
    jest.advanceTimersByTime(5000);
    await assertion;
  });

  it('gives ai.ask two minutes: Claude answers long after 5 seconds', async () => {
    const c = setup();
    c.connect();
    last().open();
    last().recv(welcome());
    const p = c.call<{ reply: string }>('ai.ask', [], 'make it red');
    jest.advanceTimersByTime(60_000);
    const { id } = JSON.parse(last().sent[1]) as { id: number };
    last().recv({ t: 'result', id, ok: true, value: { reply: 'Done.' } });
    await expect(p).resolves.toEqual({ reply: 'Done.' });

    const late = c.call('ai.ask', [], 'again');
    const assertion = expect(late).rejects.toThrow('The lamp hub did not answer.');
    jest.advanceTimersByTime(120_000);
    await assertion;
  });

  it('rejects pending calls when the socket closes', async () => {
    const c = setup();
    c.connect();
    last().open();
    last().recv(welcome());
    const p = c.call('lamp.power', true);
    last().drop();
    await expect(p).rejects.toThrow('Not connected to the lamp hub.');
    expect(c.getInfo().connected).toBe(false);
    expect(c.getInfo().everConnected).toBe(true);
  });

  it('reconnects at 0.5, 1, 2, 4 then every 4 seconds', () => {
    const c = setup();
    c.connect();
    expect(FakeWS.instances).toHaveLength(1);
    const steps = [500, 1000, 2000, 4000, 4000, 4000];
    steps.forEach((ms, i) => {
      last().drop();
      jest.advanceTimersByTime(ms - 1);
      expect(FakeWS.instances).toHaveLength(i + 1);
      jest.advanceTimersByTime(1);
      expect(FakeWS.instances).toHaveLength(i + 2);
    });
  });

  it('resets the backoff after a welcome and fires on("welcome") again on reconnect', () => {
    const c = setup();
    const got: HubMessage[] = [];
    c.on('welcome', (m) => got.push(m));
    c.connect();
    last().drop();
    jest.advanceTimersByTime(500);
    last().drop();
    jest.advanceTimersByTime(1000);
    last().open();
    last().recv(welcome());
    expect(got).toHaveLength(1);
    last().drop();
    jest.advanceTimersByTime(500);
    expect(FakeWS.instances.length).toBe(4);
    last().open();
    expect(JSON.parse(last().sent[0]).t).toBe('hello');
    last().recv(welcome(false, 9));
    expect(got).toHaveLength(2);
    expect(c.getInfo().people).toBe(9);
  });

  it('ignores invalid messages and unsubscribes listeners', () => {
    const c = setup();
    const fn = jest.fn();
    const off = c.on('people', fn);
    c.connect();
    last().open();
    last().recv('not json');
    last().recv({ t: 'bogus' });
    expect(fn).not.toHaveBeenCalled();
    last().recv({ t: 'people', count: 1 });
    off();
    last().recv({ t: 'people', count: 2 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('close stops reconnecting', () => {
    const c = setup();
    c.connect();
    last().open();
    last().recv(welcome());
    c.close();
    jest.advanceTimersByTime(20000);
    expect(FakeWS.instances).toHaveLength(1);
    expect(c.getInfo().connected).toBe(false);
  });
  it('a listener that throws does not stop the later listeners (or info subscribers)', () => {
    const c = setup();
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const later = jest.fn();
    const info = jest.fn();
    c.subscribeInfo(() => {
      throw new Error('bad info sub');
    });
    c.subscribeInfo(info);
    c.on('welcome', () => {
      throw new Error('bad listener');
    });
    c.on('welcome', later);
    c.connect();
    last().open();
    expect(() => last().recv(welcome())).not.toThrow();
    expect(later).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalled();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
  it('reconnectNow skips the backoff wait while reconnecting; does nothing when connected or closed', () => {
    const c = setup();
    c.connect();
    last().open();
    last().recv(welcome());
    c.reconnectNow();
    expect(FakeWS.instances).toHaveLength(1); // connected: nothing
    last().drop();
    // the retry waits 500 ms
    expect(FakeWS.instances).toHaveLength(1);
    c.reconnectNow();
    expect(FakeWS.instances).toHaveLength(2);
    jest.advanceTimersByTime(500);
    expect(FakeWS.instances).toHaveLength(2); // the backoff timer was replaced, not doubled
    c.close();
    c.reconnectNow();
    expect(FakeWS.instances).toHaveLength(2);
  });
});
