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

// Every legacy server-scoped ID has ':' immediately after the digest.
// The speaker following it can be any string, even a complete encoded ID.
// Use that fixed boundary for ambiguous names and pairs, never the name.
// '!' introduces a literal speaker and '~' a colliding Model pair. All
// three scopes have the same width and retain the entire server digest.
export const scopedVoice = /^compatible::@(?:[a-f0-9]{24}([:!~])|unavailable:)/;
export const modelQualified = (voice: string) => /^(?:@[a-f0-9]{24}[:!~])?@model\//.test(voice);

export function reservedSpeaker(name: string): boolean {
  // Include the earlier escape tags. Either could also have been a literal.
  return /^@model\/(?:[^/]+\/[\s\S]+|\/(?:v|p)\/)/.test(name);
}

export function compatibleSpeakerId(prefix: string, name: string): string {
  return (reservedSpeaker(name) ? prefix.slice(0, -1) + '!' : prefix) + name;
}

export function distinctPairPrefix(prefix: string): string {
  return prefix.slice(0, -1) + '~';
}

export const displayVoiceId = (id: string) => id.replace(scopedVoice, '');
