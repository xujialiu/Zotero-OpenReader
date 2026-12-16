import { sha256Hex } from '../document-id/sha256';
import { normalizeBaseURL } from './base-url';

export const OFFICIAL_ADDRESS = 'https://api.openai.com';
export const officialAddress = (address: string) => normalizeBaseURL(address) === OFFICIAL_ADDRESS;

// Scope the catalog ID, never the spoken voice name or label. The digest
// keeps server paths and query strings out of favorites and document IDs.
export function compatibleVoicePrefix(address: string): string {
  const digest = sha256Hex(new TextEncoder().encode(normalizeBaseURL(address)));
  return '@' + digest.slice(0, 24) + ':';
}

export const scopedVoice = /^compatible::@(?:[a-f0-9]{24}|unavailable):/;
export const displayVoiceId = (id: string) => id.replace(scopedVoice, '');
