import type { Idea } from '../store/types';
import { createGithubIssue } from './github';

const IDEA: Idea = {
  id: 'idea-1',
  title: 'Sunrise alarm',
  details: 'Fade the lamp in at a set wake-up time.',
  createdAt: 1,
  status: 'new',
  source: 'ai',
};

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });

function fakeFetch(respond: () => Promise<Response>) {
  return jest.fn((_input: RequestInfo | URL, _init?: RequestInit) => respond());
}

test('POSTs https://api.github.com/repos/o/r/issues with Bearer token, X-GitHub-Api-Version 2022-11-28, title and body; resolves html_url', async () => {
  const fetchImpl = fakeFetch(async () => json({ number: 7, html_url: 'https://github.com/o/r/issues/7' }, 201));

  const url = await createGithubIssue(IDEA, { repo: 'o/r', token: 'ghp_test', fetchImpl });

  expect(url).toBe('https://github.com/o/r/issues/7');
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [input, init] = fetchImpl.mock.calls[0];
  expect(input).toBe('https://api.github.com/repos/o/r/issues');
  expect(init?.method).toBe('POST');
  const headers = new Headers(init?.headers);
  expect(headers.get('Authorization')).toBe('Bearer ghp_test');
  expect(headers.get('X-GitHub-Api-Version')).toBe('2022-11-28');
  expect(headers.get('Accept')).toBe('application/vnd.github+json');
  expect(JSON.parse(String(init?.body))).toEqual({
    title: 'Sunrise alarm',
    body: 'Fade the lamp in at a set wake-up time.',
  });
});

test('a repo typed with surrounding spaces still targets owner/repo', async () => {
  const fetchImpl = fakeFetch(async () => json({ html_url: 'https://github.com/o/r/issues/8' }, 201));

  await createGithubIssue(IDEA, { repo: ' o/r \n', token: 'ghp_test', fetchImpl });

  expect(fetchImpl.mock.calls[0][0]).toBe('https://api.github.com/repos/o/r/issues');
});

describe('401 -> "GitHub token was rejected."; 404 -> "Repository not found (check owner/repo and token access)."; network -> "Could not reach GitHub."', () => {
  test.each([
    [401, 'GitHub token was rejected.'],
    [404, 'Repository not found (check owner/repo and token access).'],
  ])('%i -> %s', async (status, message) => {
    const fetchImpl = fakeFetch(async () => json({ message: 'Bad credentials' }, status));

    await expect(createGithubIssue(IDEA, { repo: 'o/r', token: 'ghp_test', fetchImpl })).rejects.toThrow(
      new Error(message),
    );
  });

  test('network -> "Could not reach GitHub."', async () => {
    const fetchImpl = fakeFetch(async () => {
      throw new TypeError('Network request failed');
    });

    await expect(createGithubIssue(IDEA, { repo: 'o/r', token: 'ghp_test', fetchImpl })).rejects.toThrow(
      new Error('Could not reach GitHub.'),
    );
  });
});

test("other errors name the status and GitHub's message", async () => {
  const fetchImpl = fakeFetch(async () => json({ message: 'Resource not accessible by personal access token' }, 403));

  await expect(createGithubIssue(IDEA, { repo: 'o/r', token: 'ghp_test', fetchImpl })).rejects.toThrow(
    /403.*Resource not accessible by personal access token/,
  );
});

test.each([
  ['a reply without html_url', () => json({ number: 7 }, 201)],
  ['a reply that is not JSON', () => new Response('<html>oops</html>', { status: 201 })],
])('%s rejects with a friendly error', async (_name, reply) => {
  const fetchImpl = fakeFetch(async () => reply());

  await expect(createGithubIssue(IDEA, { repo: 'o/r', token: 'ghp_test', fetchImpl })).rejects.toThrow(
    new Error('Unexpected reply from GitHub.'),
  );
});
