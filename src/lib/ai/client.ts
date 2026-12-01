/**
 * Anthropic client for the user's own API key, on their own phone.
 */
import Anthropic from '@anthropic-ai/sdk';

/**
 * The key is the owner's own and never leaves their device except to call the API, so the SDK's
 * browser guard is switched off (the web build looks like a browser to it).
 */
export function createClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}
