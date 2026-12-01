/**
 * Anthropic client for the user's own API key, on their own phone.
 */
import Anthropic from '@anthropic-ai/sdk';

/** One retry at most: a retried request can run, and bill, a whole answer again. */
const MAX_RETRIES = 1;
/** A hung request gives up after 5 minutes (the SDK default is 10, per attempt). */
const TIMEOUT_MS = 300_000;

/**
 * The key is the owner's own and never leaves their device except to call the API, so the SDK's
 * browser guard is switched off (the web build looks like a browser to it).
 */
export function createClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: MAX_RETRIES, timeout: TIMEOUT_MS });
}
