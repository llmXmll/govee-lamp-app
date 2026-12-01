/**
 * Optional: turn an idea from the inbox into a GitHub issue on the owner's repo, so the app can
 * grow new code features. Uses the REST API with the user's token (secrets.githubToken).
 */
import type { Idea } from '../store/types';

export interface GithubIssueTarget {
  /** "owner/repo" */
  repo: string;
  token: string;
  /** Tests inject a fake fetch. */
  fetchImpl?: typeof fetch;
}

/** POST /repos/{owner}/{repo}/issues; resolves the issue's html_url. Rejects with a friendly Error. */
export async function createGithubIssue(idea: Idea, target: GithubIssueTarget): Promise<string> {
  // Called unbound: browsers reject window.fetch called as a method of another object.
  const fetchImpl = target.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(`https://api.github.com/repos/${target.repo.trim()}/issues`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${target.token}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ title: idea.title, body: idea.details }),
    });
  } catch {
    throw new Error('Could not reach GitHub.');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error(failureMessage(res.status, data));
  const url = isRecord(data) ? data.html_url : undefined;
  if (typeof url !== 'string') throw new Error('Unexpected reply from GitHub.');
  return url;
}

function failureMessage(status: number, data: unknown): string {
  if (status === 401) return 'GitHub token was rejected.';
  if (status === 404) return 'Repository not found (check owner/repo and token access).';
  const detail = isRecord(data) && typeof data.message === 'string' ? `: ${data.message}` : '.';
  return `GitHub error ${status}${detail}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
