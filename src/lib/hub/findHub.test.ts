/** @jest-environment node */
import { findHub, HUB_SWEEP } from './findHub';

type Answer = { app: string; version: number; name: string } | 'hang';

/** A fetch where each host answers as `hosts` says; anything else hangs until aborted. Records every URL. */
function fakeFetch(hosts: Record<string, Answer>) {
  const urls: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchImpl = jest.fn((input: string, init?: { signal?: AbortSignal }) => {
    urls.push(input);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const host = new URL(input).hostname;
    const answer = hosts[host] ?? 'hang';
    return new Promise((resolve, reject) => {
      const done = () => {
        inFlight -= 1;
      };
      init?.signal?.addEventListener('abort', () => {
        done();
        reject(new Error('aborted'));
      });
      if (answer !== 'hang') {
        setTimeout(() => {
          done();
          resolve({ ok: true, json: async () => answer });
        }, 1);
      }
    });
  }) as unknown as typeof fetch & jest.Mock;
  return { fetchImpl, urls, maxInFlight: () => maxInFlight };
}

const HUB = { app: 'lamp-studio-hub', version: 1, name: 'apurv-mac' };

test('sweep values: 32 in flight, 400 ms each', () => {
  expect(HUB_SWEEP).toEqual({ concurrency: 32, timeoutMs: 400 });
});

test('the saved address answers: returned without a sweep', async () => {
  const f = fakeFetch({ '192.168.1.40': HUB });
  await expect(findHub({ saved: '192.168.1.40', lampIp: '192.168.1.66', fetchImpl: f.fetchImpl })).resolves.toBe('192.168.1.40');
  expect(f.urls).toEqual(['http://192.168.1.40:8080/hub.json']);
});

test('sweeps the lamp IP /24 and finds 192.168.1.40', async () => {
  const f = fakeFetch({ '192.168.1.40': HUB });
  await expect(findHub({ saved: null, lampIp: '192.168.1.66', fetchImpl: f.fetchImpl, timeoutMs: 20 })).resolves.toBe('192.168.1.40');
  expect(f.urls.every((u) => /^http:\/\/192\.168\.1\.\d+:8080\/hub\.json$/.test(u))).toBe(true);
  expect(f.maxInFlight()).toBeLessThanOrEqual(32);
});

test('a saved address that is silent falls back to the sweep', async () => {
  const f = fakeFetch({ '192.168.1.41': HUB });
  await expect(findHub({ saved: '192.168.1.40', lampIp: '192.168.1.66', fetchImpl: f.fetchImpl, timeoutMs: 20 })).resolves.toBe('192.168.1.41');
  expect(f.urls[0]).toBe('http://192.168.1.40:8080/hub.json');
  expect(f.urls.filter((u) => u.includes('//192.168.1.40:'))).toHaveLength(1);
});

test('ignores a server whose hub.json names another app', async () => {
  const f = fakeFetch({ '192.168.1.40': { ...HUB, app: 'something-else' }, '192.168.1.200': HUB });
  await expect(findHub({ saved: '192.168.1.40', lampIp: '192.168.1.66', fetchImpl: f.fetchImpl, timeoutMs: 20 })).resolves.toBe('192.168.1.200');
});

test('null after every host times out; at most 32 in flight; all 254 hosts tried', async () => {
  const f = fakeFetch({});
  await expect(findHub({ saved: null, lampIp: '192.168.1.66', fetchImpl: f.fetchImpl, timeoutMs: 10 })).resolves.toBeNull();
  expect(f.urls).toHaveLength(254);
  expect(f.maxInFlight()).toBe(32);
});

test('no lamp IP and no saved address: null without fetching', async () => {
  const f = fakeFetch({});
  await expect(findHub({ saved: null, lampIp: null, fetchImpl: f.fetchImpl })).resolves.toBeNull();
  expect(f.fetchImpl).not.toHaveBeenCalled();
});

test('a fetch that throws at once counts as no answer', async () => {
  const fetchImpl = jest.fn(async () => {
    throw new Error('Network request failed');
  }) as unknown as typeof fetch;
  await expect(findHub({ saved: '192.168.1.40', lampIp: null, fetchImpl })).resolves.toBeNull();
});
