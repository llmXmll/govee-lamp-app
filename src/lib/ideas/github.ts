/**
 * Optional: turn an idea from the inbox into a GitHub issue on the owner's repo, so the app can
 * grow new code features. Uses the REST API with the user's token (secrets.githubToken).
 *
 * CONTRACT STUB: implemented test-first by the plan task that owns this file.
 */
import { notImplemented } from '../notImplemented';
import type { Idea } from '../store/types';

export interface GithubIssueTarget {
  /** "owner/repo" */
  repo: string;
  token: string;
  /** Tests inject a fake fetch. */
  fetchImpl?: typeof fetch;
}

/** POST /repos/{owner}/{repo}/issues; resolves the issue's html_url. Rejects with a friendly Error. */
export async function createGithubIssue(_idea: Idea, _target: GithubIssueTarget): Promise<string> {
  return notImplemented('createGithubIssue');
}
