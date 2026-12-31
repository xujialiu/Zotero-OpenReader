/**
 * Based on OpenReader's `src/core/document/anchor.ts` (its ADR 0013's copy
 * rule). Source: xujialiu/OpenReader@18b37fb (issues #282/#283), ported for
 * plugin issue #234. Local fixes #351 and #352 preserve original offsets
 * and rank approximate occurrences. Keep both matchers in step so a shared
 * Positions File item resolves to the same quotation in both products
 * (docs/spec/SYNC-FORMAT.md, section 6.5). References below are OpenReader's.
 */

/**
 * The **text anchor** half of a Reading Position (ADR 0008): a quotation of the
 * Utterance, with enough of the text around it to find it again, and the
 * matching that decides whether a locator landed where it claims.
 *
 * This file exists because of one failure mode. A CFI handed between this app
 * and the desktop plugin does not fail by raising an error — Zotero's CFI
 * generator and resolver disagree about text steps, and issues #3 and #4 showed
 * the result is a **silent resolution to the wrong node**. "A bookmark that
 * quietly lands three paragraphs away is worse than no bookmark." So text, not
 * the locator, is the arbiter of whether a place is the right place. The
 * renderer already works this way for the highlight; ADR 0008 makes it the rule
 * for positions too.
 *
 * ## Normalisation is load-bearing
 *
 * Anchors are normalised on **both** the storing and the matching side.
 *
 * Storing is NFC, because that is the form Zotero normalises EPUB text to, so
 * an anchor written here is directly comparable to one written there. The
 * plugin has already been bitten once by an exact comparison against a document
 * that happened to be NFD, and the failure was silent.
 *
 * Matching is stricter than a single normal form, and deliberately so. The
 * character search tries the anchor in NFC **and** in NFD, which keeps every
 * offset a true offset into the text that was searched — normalising a copy of
 * the document would produce offsets into the copy, and the renderer builds its
 * `Range` from offsets into the real text. Below that, matching falls to the
 * token keys of `core/align.ts`, which are NFKC-folded: NFKC subsumes canonical
 * composition, so an NFD document and an NFC anchor fold to the same key
 * without either side being rewritten. NFC, NFD and NFKC are all measured
 * working on this Hermes (notes/NOTES_2026-09-19.md).
 *
 * ## Why the aligner
 *
 * `core/align.ts` is 292 lines of longest-common-subsequence matching with
 * bridging, written for the same class of problem — a provider reporting words
 * that differ from the ones it was given. An anchor that no longer matches
 * exactly, because the document was re-flowed or re-punctuated, is the same
 * question asked of different inputs, and ADR 0008 names it as the reason this
 * design is cheap here.
 *
 * ## What is never used to find a place
 *
 * Counting Utterances. `sentencex` here and SDT in the desktop plugin segment
 * differently (ADR 0006), so "the 214th utterance" is a different place on each
 * side. Nothing in this directory takes an Utterance index.
 */

import { alignWords, type TimedWord, tokenize } from './align';

type Token = ReturnType<typeof tokenize>[number];

/**
 * How many code units of the document either side of the quotation are kept.
 *
 * Enough to separate two occurrences of a repeated sentence — a chapter
 * epigraph, a refrain, "He said nothing." — and short enough that an anchor per
 * Document stays a few hundred bytes in a file the owner syncs.
 */
export const ANCHOR_CONTEXT = 32;

/**
 * A quotation of the Utterance and its surroundings, all NFC.
 *
 * `prefix` and `suffix` are **only** used to choose between places that match
 * the quotation equally well. They never make a match where `exact` did not,
 * which keeps one thing deciding whether the text agrees and a different thing
 * deciding which of two agreements is meant.
 */
export interface TextAnchor {
  /** The Utterance itself. */
  exact: string;
  /** The document's text immediately before it. Empty when the quotation starts the text it came from. */
  prefix: string;
  /** The document's text immediately after it. */
  suffix: string;
}

/** The normal form an anchor is stored in. NFC, because that is what Zotero writes (ADR 0008). */
export function normalizeAnchorText(text: string): string {
  return text.normalize('NFC');
}

/**
 * An anchor for the characters `[start, end)` of `text`.
 *
 * `text` is the enclosing text the quotation came out of — for EPUB the Block,
 * whose own text the renderer reports verbatim — and `start`/`end` are UTF-16
 * code-unit offsets into it, the same coordinates `UtteranceSpan` and a Word
 * Timing use. The context comes from that same text, which is why this takes
 * the enclosing text rather than the quotation alone: an anchor built from the
 * Utterance by itself has no context and cannot tell two identical paragraphs
 * apart.
 */
export function createTextAnchor(text: string, start: number, end: number, context: number = ANCHOR_CONTEXT): TextAnchor {
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  return {
    exact: normalizeAnchorText(text.slice(from, to)),
    prefix: normalizeAnchorText(text.slice(Math.max(0, from - context), from)),
    suffix: normalizeAnchorText(text.slice(to, Math.min(text.length, to + context))),
  };
}

/**
 * How well a place's text agrees with an anchor.
 *
 * `exact` — the same characters, once the two normal forms are accounted for.
 * `aligned` — the same words, or nearly, found through `core/align.ts`. The
 * distinction is kept rather than collapsed into a boolean because it is what a
 * debug line needs to say, and because a caller that wants to rewrite a stored
 * locator should know which kind of agreement it is acting on.
 */
export type AnchorAgreement = 'exact' | 'aligned';

/** Where an anchor was found in a text, and on what evidence. */
export interface AnchorMatch {
  /** UTF-16 code-unit offsets into the text that was searched, half-open. */
  start: number;
  end: number;
  agreement: AnchorAgreement;
  /** The fraction of the anchor's own words that were found. 1 whenever every one of them was. */
  matched: number;
  /** How many words of `prefix` and `suffix` also matched, either side. This is what chooses between repeated text. */
  context: number;
  /** Another place in the same text matched exactly as well. Nothing may choose between them (philosophy rule 1). */
  ambiguous: boolean;
}

/**
 * Below this fraction of the anchor's words, the text is not called the same
 * Utterance. Chosen to be strict rather than generous: the cost of refusing is
 * that the owner resumes at the start of a document, and the cost of accepting
 * is the silent three-paragraph drift ADR 0008 exists to prevent.
 */
const MIN_MATCHED = 0.7;

/**
 * And of the matched region, this fraction has to be the anchor's own words.
 *
 * A longest common subsequence is a *subsequence*: without this, the handful of
 * common words in "and the of to" would pair across half a chapter and report a
 * span covering all of it. The density test is what makes an aligned match a
 * place rather than a smear.
 */
const MIN_DENSITY = 0.5;

// Token boundaries are chosen before the tokenizer folds each key. Fold
// only these one-unit separators first, keeping all source offsets (#635).
function foldTokenPunctuation(text: string): string {
  return text.replace(/[．，＇]/gu, ch => ch.normalize('NFKC'));
}

/**
 * Where `anchor` sits in `text`, or null when it is not there.
 *
 * Tried in order — the same characters, then the same words in the same order,
 * then nearly the same words — and the first kind that finds anything is the
 * only kind considered, so a weaker match never outranks a stronger one
 * somewhere else in the same text.
 *
 * Returns null, and never a guess, when the text does not hold the anchor. An
 * anchor whose quotation contains no letter or digit — a scene break written
 * `* * *` is an Utterance and is not Speakable — can only ever match by
 * characters, because there is nothing for the aligner to pair.
 */
export function matchAnchor(anchor: TextAnchor, text: string, options?: {
  approximate?: boolean;
  /** Restrict hits before ranking, e.g. to a PDF page within a continued sentence. */
  accept?(start: number, end: number): boolean;
}): AnchorMatch | null {
  if (!anchor.exact || !text) return null;
  const tokenText = foldTokenPunctuation(text);
  const tokens = tokenize(tokenText);

  let agreement: AnchorAgreement = 'exact';
  const characters = characterSpans(text, anchor.exact);
  // A substring inside another word/number is not an exact quotation (#282).
  const eligible = (span: Span) => !options?.accept || options.accept(span.start, span.end);
  let spans = characters.filter(span => eligible(span) && quotationEdgesAgree(anchor, text, span) && tokenEdgesAgree(anchor, text, tokens, span));

  if (!spans.length) {
    agreement = 'aligned';
    const quote = foldTokenPunctuation(anchor.exact);
    const keys = tokenize(quote).map((token) => token.key);
    if (!keys.length) return null;
    spans = runSpans(tokens, keys).filter((span) => eligible(span) && quotationEdgesAgree(anchor, text, span));
    if (!spans.length) {
      // Token-exact matching may still find a valid reflowed quotation elsewhere,
      // but an approximate match must not rescue a rejected character substring.
      if (characters.length || options?.approximate === false) return null;
      // A bare, whole-Block heading needs all its words: dropping its number
      // would turn "Volume One Chapter 1" into "Volume One Chapter 10".
      if (!anchor.prefix && !anchor.suffix && WORD_END.test(anchor.exact)) return null;
      spans = alignedSpans(quote, tokenText, tokens, keys).filter(eligible);
    }
    spans = spans.filter((span) => quotationEdgesAgree(anchor, text, span));
  }

  const prefix = contextWords(anchor.prefix, 'prefix');
  const suffix = contextWords(anchor.suffix, 'suffix');
  // Keep only the winner and whether it tied. Every occurrence is eligible,
  // not just a prefix of the Block (#283); no sort or per-hit full-text scan.
  let best: AnchorMatch | null = null;
  for (const span of spans) {
    const candidate: AnchorMatch = { ...span, agreement, context: contextScore(text, tokens, prefix, suffix, span), ambiguous: false };
    const order = best ? compareMatches(candidate, best) : -1;
    if (order < 0) best = candidate;
    else if (order === 0 && best) best.ambiguous = true;
  }
  return best;
}

/**
 * Whether the quotation holds anything the word matching can work with — which
 * is the same question as whether it is **Speakable** (CONTEXT.md).
 *
 * An anchor that is not can still be found by an exact character match, and can
 * never be found by anything else, so a failed search on one means something
 * different from a failed search on an ordinary sentence. `resolveReadingPosition`
 * reports the difference rather than calling both "not found".
 */
export function anchorHasWords(anchor: TextAnchor): boolean {
  return tokenize(foldTokenPunctuation(anchor.exact)).length > 0;
}

/**
 * Which of two matches is the better place, for `Array.prototype.sort` —
 * negative when `a` is better.
 *
 * Stronger agreement first, then more of the anchor found, then more of the
 * context around it. Zero means nothing distinguishes them, which is the answer
 * that makes a position ambiguous rather than resolved.
 */
export function compareMatches(a: AnchorMatch, b: AnchorMatch): number {
  if (a.agreement !== b.agreement) return a.agreement === 'exact' ? -1 : 1;
  if (a.matched !== b.matched) return b.matched - a.matched;
  return b.context - a.context;
}

interface Span {
  start: number;
  end: number;
  matched: number;
}

/**
 * Every place the quotation appears as characters: the anchor as stored, then
 * composed, then decomposed.
 *
 * Both normal forms are searched for rather than one of them being imposed on
 * the document, and that is the load-bearing choice. Normalising the text would
 * produce a *copy* of it, and every offset found would be an offset into the
 * copy — while the renderer builds its `Range` from offsets into the real text.
 * Searching for the other spelling instead keeps them true (ADR 0008).
 *
 * One block can contain both spellings when an accent crosses text nodes.
 * Context ranks all occurrences together (#283).
 */
function characterSpans(text: string, exact: string): Span[] {
  const spans: Span[] = [];
  const spellings = new Set([exact, exact.normalize('NFC'), exact.normalize('NFD')]);
  for (const spelling of spellings) {
    for (let start = text.indexOf(spelling); start >= 0; start = text.indexOf(spelling, start + 1)) {
      spans.push({ start, end: start + spelling.length, matched: 1 });
    }
  }
  // One quotation can mix precomposed letters with an accent split
  // across two SDT nodes. Search NFC too, mapping grapheme boundaries
  // back to the original text. Never count a direct hit twice (#351).
  const normalized = text.normalize('NFC');
  const quote = exact.normalize('NFC');
  if (normalized !== text && normalized.includes(quote)) {
    const offsets = new Map<number, number>([[0, 0]]);
    let at = 0;
    for (const { segment, index } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
      at += segment.normalize('NFC').length;
      offsets.set(at, index + segment.length);
    }
    const seen = new Set(spans.map(span => span.start));
    for (let i = normalized.indexOf(quote); i >= 0; i = normalized.indexOf(quote, i + 1)) {
      const start = offsets.get(i);
      const end = offsets.get(i + quote.length);
      if (start !== undefined && end !== undefined && !seen.has(start)) spans.push({ start, end, matched: 1 });
    }
  }
  return spans;
}

const WORD_START = /^[\p{L}\p{M}\p{N}]/u;
const WORD_END = /[\p{L}\p{M}\p{N}]$/u;

/**
 * A quotation cannot cut a word/number unless its own stored context attests
 * that adjacency. Unlike ASCII word boundaries this also protects Han text,
 * combining marks and astral letters. Context permits legitimate adjacent text
 * in scripts without spaces; empty context never invents such a boundary.
 */
function quotationEdgesAgree(anchor: TextAnchor, text: string, span: Span): boolean {
  const before = Array.from(text.slice(Math.max(0, span.start - 2), span.start)).at(-1) ?? '';
  const after = text.slice(span.end, span.end + 2);
  if (WORD_END.test(before) && WORD_START.test(text.slice(span.start, span.start + 2)) && !anchor.prefix.endsWith(before)) return false;
  if (WORD_END.test(text.slice(Math.max(0, span.end - 2), span.end)) && WORD_START.test(after)) {
    const next = Array.from(after)[0] ?? '';
    if (!anchor.suffix.startsWith(next)) return false;
  }
  return true;
}

/** Character hits can split a token at punctuation (#566). A separator
 * alone is weak evidence: the period in "1. Next" cannot attest "1.1".
 * Check through the next character in the token, in either direction. */
function tokenEdgesAgree(anchor: TextAnchor, text: string, tokens: readonly Token[], span: Span): boolean {
  const first = tokens[tokenBoundary(tokens, token => token.end > span.start)];
  if (first && first.start < span.start) {
    const before = Array.from(text.slice(Math.max(first.start, span.start - 4), span.start));
    const previous = before[before.length - 1];
    const edge = WORD_END.test(previous) ? previous : before.slice(-2).join('');
    if (!anchor.prefix.endsWith(edge)) return false;
  }
  const last = tokens[tokenBoundary(tokens, token => token.end > span.end)];
  if (last && last.start < span.end) {
    const after = Array.from(text.slice(span.end, Math.min(last.end, span.end + 4)));
    // The tokenizer includes a closing quote in the word's range. Only
    // internal punctuation has another character to attest (#641).
    if (after.length === 1 && !WORD_START.test(after[0])) return true;
    const edge = WORD_START.test(after[0]) ? after[0] : after.slice(0, 2).join('');
    if (!anchor.suffix.startsWith(edge)) return false;
  }
  return true;
}

/** Every run of `tokens` whose keys are exactly the anchor's, in order: the same words, spelled or spaced differently. */
function runSpans(tokens: readonly Token[], keys: readonly string[]): Span[] {
  const out: Span[] = [];
  for (let i = 0; i + keys.length <= tokens.length; i++) {
    let j = 0;
    while (j < keys.length && tokens[i + j].key === keys[j]) j++;
    if (j === keys.length) out.push({ start: tokens[i].start, end: tokens[i + keys.length - 1].end, matched: 1 });
  }
  return out;
}

/**
 * Score every local placement by its longest common subsequence (LCS).
 * A single best prefix can stretch past the density limit and hide a
 * later, shorter match (#489). For each start keep the shortest span
 * at its best score so a stray later word cannot create a tie (#352).
 */
function alignedSpans(exact: string, text: string, tokens: readonly Token[], keys: readonly string[]): Span[] {
  if (tokens.length < keys.length * MIN_MATCHED) return [];
  // Respect the speech aligner's work bound for paragraph-sized anchors.
  if (tokens.length * keys.length > 4_000_000) {
    const match = alignedSpan(exact, text, tokens, keys.length);
    if (!match) return [];
    const words = tokens.filter(t => t.start >= match.start && t.end <= match.end).map(t => t.key);
    return runSpans(tokens, words).map(span => ({ ...span, matched: match.matched }));
  }
  // Semi-local LCS. For all possible suffix starts s, each quotation
  // column adds one to the score exactly when s <= lastStart[column].
  // Each new text row adds one exactly when s > unchangedThrough.
  // This represents every suffix score using just one row of thresholds.
  const lastStart = new Int32Array(keys.length).fill(-1);
  const maxWidth = Math.floor(keys.length / MIN_DENSITY);
  const starts = new Uint8Array(maxWidth);
  const places = new Map<number, Span>();
  for (let i = 0; i < tokens.length; i++) {
    let unchangedThrough = i;
    for (let j = 0; j < keys.length; j++) {
      // A match takes the diagonal plus one, swapping the two thresholds.
      // A mismatch takes the better neighbor, leaving the smaller threshold
      // in the column and carrying the larger one to the right.
      const prior = lastStart[j];
      if (tokens[i].key === keys[j] || prior > unchangedThrough) {
        lastStart[j] = unchangedThrough;
        unchangedThrough = prior;
      }
    }

    // The row inserts i and removes the final carried threshold. Only
    // starts within maxWidth can pass density, even with every word matched.
    starts[i % maxWidth] = 1;
    const lower = Math.max(0, i - maxWidth + 1);
    if (unchangedThrough >= lower) starts[unchangedThrough % maxWidth] = 0;
    let score = 0;
    for (let from = i; from >= lower && from > unchangedThrough; from--) {
      if (!starts[from % maxWidth]) continue;
      // Each threshold crossed adds one match. Both ends now contribute.
      score++;
      const matched = score / keys.length;
      if (matched >= MIN_MATCHED && score / (i - from + 1) >= MIN_DENSITY && matched > (places.get(from)?.matched ?? 0)) {
        places.set(from, { start: tokens[from].start, end: tokens[i].end, matched });
      }
    }
  }
  return [...places.values()];
}

function alignedSpan(exact: string, text: string, tokens: readonly Token[], total: number): Span | null {
  const words: TimedWord[] = tokenize(exact).map((token, i) => ({ text: exact.slice(token.start, token.end), start: i, end: i + 1 }));
  const report = alignWords(words, text);
  if (!report.timestamps.length) return null;
  const matched = report.paired / total;
  if (matched < MIN_MATCHED) return null;
  const start = report.timestamps[0].charStart;
  const end = report.timestamps[report.timestamps.length - 1].charEnd;
  const inside = tokens.filter((token) => token.start >= start && token.end <= end).length;
  if (!inside || report.paired / inside < MIN_DENSITY) return null;
  return { start, end, matched };
}

interface ContextWords {
  keys: string[];
  clipped: boolean;
  window: string | null;
}

function contextWords(text: string, side: 'prefix' | 'suffix'): ContextWords {
  const words = tokenize(foldTokenPunctuation(text));
  // Only the far edge can be a fragment, e.g. "he" cut from "she".
  // Capture slices before NFC, so even a shorter string may fill the window.
  const touchesEdge = side === 'prefix' ? words[0]?.start === 0 : words.at(-1)?.end === text.length;
  const full = text.normalize('NFD').length >= ANCHOR_CONTEXT;
  return { keys: words.map(word => word.key), clipped: touchesEdge && full, window: full ? normalizeAnchorText(text) : null };
}

/**
 * How many words of the stored context also match, immediately before and
 * immediately after the span — counted backwards from the quotation on one side
 * and forwards on the other, stopping at the first word that differs.
 *
 * Counted in words rather than characters so that a document whose whitespace,
 * punctuation or normalisation differs still scores; the keys are
 * `core/align.ts`'s, so this is the same comparison the match itself used.
 */
function contextScore(text: string, tokens: readonly Token[], prefix: ContextWords, suffix: ContextWords, span: Span): number {
  // Tokens are ordered in original-text coordinates. Find the two edges in
  // log time, then inspect only the stored context (32 code units per side).
  const before = tokenBoundary(tokens, (token) => token.end > span.start);
  const after = tokenBoundary(tokens, (token) => token.start >= span.end);
  let left = 0;
  for (let i = 1; i <= Math.min(before, prefix.keys.length); i++) {
    const actual = tokens[before - i].key;
    const expected = prefix.keys[prefix.keys.length - i];
    if (actual !== expected && !(prefix.clipped && i === prefix.keys.length && actual.endsWith(expected))) break;
    left++;
  }
  let right = 0;
  for (let i = 0; i < Math.min(tokens.length - after, suffix.keys.length); i++) {
    const actual = tokens[after + i].key;
    const expected = suffix.keys[i];
    if (actual !== expected && !(suffix.clipped && i === suffix.keys.length - 1 && actual.startsWith(expected))) break;
    right++;
  }
  // Cutting "1.2" to ".2" drops the separator during tokenization.
  // The same captured window after NFC still earns every word.
  if (left < prefix.keys.length && prefix.window) {
    const before = text.slice(Math.max(0, span.start - ANCHOR_CONTEXT), span.start);
    if (normalizeAnchorText(before) === prefix.window) left = prefix.keys.length;
  }
  if (right < suffix.keys.length && suffix.window) {
    const after = text.slice(span.end, span.end + ANCHOR_CONTEXT);
    if (normalizeAnchorText(after) === suffix.window) right = suffix.keys.length;
  }
  return left + right;
}

/** First token satisfying a monotone predicate, or tokens.length. */
function tokenBoundary(tokens: readonly Token[], after: (token: Token) => boolean): number {
  let low = 0;
  let high = tokens.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (after(tokens[middle])) high = middle;
    else low = middle + 1;
  }
  return low;
}
