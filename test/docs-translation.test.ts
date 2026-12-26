import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkTranslations } from '../scripts/check-translations.mjs';

/**
 * The Chinese pages against the English ones (issue #29).
 *
 * A Chinese page that has quietly fallen behind an English edit is worse
 * than no Chinese page: it reads as current and is wrong. So every `X.zh.md`
 * opens with the hash of the `X.md` it was translated from, and this fails
 * when that hash has moved — the way test/prefs-defaults.test.ts pins
 * DEFAULTS against addon/prefs.js. Update the translation, then run
 * `npm run docs:pin -- <English paths...>` to record the reviewed hashes.
 *
 * The pairing is required both ways, so a tutorial added in English cannot
 * ship untranslated. notes/ is out of scope by design; docs/ is in since
 * PHILOSOPHY.md moved there with its translation (issue #109). Only docs/'s
 * top-level pages are in: a subdirectory of docs/ (`docs/spec/`, the sync
 * folder's contract with OpenReader, issue #126) holds developer documents
 * that never go on the site and change with the format, and is out of scope
 * on purpose.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { pairs, orphans } = checkTranslations(root);

describe('the Chinese pages', () => {
  it.each(pairs)('$source has a translation', ({ translated, missing }) => {
    expect(missing, translated).toBe(false);
  });

  it.each(pairs)('$source and its translation are the same revision', ({ error }) => {
    expect(error).toBeUndefined();
  });

  it('every translated page belongs to an English one', () => {
    expect(orphans).toEqual([]);
  });
});
