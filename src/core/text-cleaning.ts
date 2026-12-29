import { composeSpeechText, type ReplacedSpan, type ReplacementRange, type SpeechText } from './replacements';
import { prepareSpeechText } from './speech-text';
import type { ProviderId } from './providers/types';

export type CleaningDocumentType = 'pdf' | 'epub' | 'snapshot';
export type CleaningProvider = ProviderId | 'zotero-standard' | 'zotero-premium';

export interface TextCleaningContext {
  documentType?: CleaningDocumentType;
  provider?: CleaningProvider;
}

export interface TextCleaningRule {
  readonly id: string;
  readonly scope: {
    readonly documentTypes: 'all' | readonly CleaningDocumentType[];
    readonly providers: 'all' | readonly CleaningProvider[];
  };
  /** Sorted, unique UTF-16 deletion positions; built-in scans must have bounded work. */
  remove(text: string): readonly number[];
}

/** Plugin-owned rules, not user-editable or synced Replacement rows (ADR 0025). */
export const TEXT_CLEANING_RULES: readonly TextCleaningRule[] = [
  { id: 'chinese-whitespace', scope: { documentTypes: 'all', providers: 'all' }, remove: chineseWhitespace },
];

export interface PreparedDocumentSpeech extends SpeechText {
  bracketsRemoved: number;
  cleaning: Array<{ id: string; removed: number }>;
}

export interface FootnoteOmissions {
  /** UTF-16 positions in the original normalized Segment, before long-Segment subdivision. */
  markers: number[];
  notes: number[];
  citations?: number[];
}

export interface SpeechPreparationOptions {
  footnotes?: FootnoteOmissions;
  stripBrackets?: boolean;
  bracketPairs?: string;
  context?: TextCleaningContext;
  /** A maintained rule list, never user-supplied patterns. */
  rules?: readonly TextCleaningRule[];
}

const HAN = /^\p{Script=Han}$/u;
const WHITESPACE = /^\s$/u;
const CHINESE_PUNCTUATION = new Set(Array.from('，。！？；：、（）【】《》〈〉「」『』“”‘’〔〕［］｛｝…—·'));

/** A linear code-point scan; the returned positions are UTF-16 code units. */
function chineseWhitespace(text: string): number[] {
  const removed: number[] = [];
  let previous = '', whitespace = -1, at = 0;
  for (const char of text) {
    if (WHITESPACE.test(char)) {
      if (whitespace < 0) whitespace = at;
    } else {
      if (whitespace >= 0 && ((HAN.test(previous) && (HAN.test(char) || CHINESE_PUNCTUATION.has(char)))
        || (HAN.test(char) && CHINESE_PUNCTUATION.has(previous)))) {
        for (let i = whitespace; i < at; i++) removed.push(i);
      }
      whitespace = -1;
      previous = char;
    }
    at += char.length;
  }
  return removed;
}

const markerClosing: Record<string, string> = { '[': ']', '(': ')', '【': '】', '（': '）' };

/** Drop the separator beside an omitted citation in [1, 2]. A surviving
 * number, a Replacement or a locator such as "Table 3" keeps its place. */
function citationDeletions(text: string, offsets: number[], protectedAt: (at: number) => boolean): Set<number> {
  const gone = new Set(offsets.filter(at => !protectedAt(at)));
  if (!gone.size) return gone;
  const separator = (at: number) => /[,;，、–—-]/u.test(text[at]) && !protectedAt(at);
  const pending: string[] = [];
  for (let i = 0; i < text.length;) {
    if (!gone.has(i)) {
      const close = markerClosing[text[i]];
      if (close) pending.push(close);
      else if (text[i] === pending.at(-1)) pending.pop();
      i++;
      continue;
    }
    const first = i;
    const bracket = pending.at(-1);
    const before = first - (text[first - 1] === ' ' ? 2 : 1);
    // In (Smith24, Jones27) the comma separates names. Only an item
    // beginning at a delimiter can take a list separator with it.
    if (bracket && markerClosing[text[before]] !== bracket && !separator(before)) {
      while (gone.has(i)) i++;
      continue;
    }
    let multiple = false;
    for (;;) {
      while (gone.has(i)) i++;
      if (!separator(i)) break;
      const next = i + (text[i + 1] === ' ' && !protectedAt(i + 1) ? 2 : 1);
      if (!gone.has(next)) break;
      multiple = true;
      while (i < next) gone.add(i++);
    }
    if (bracket && separator(i)) {
      gone.add(i);
      if (text[i + 1] === ' ' && !protectedAt(i + 1)) gone.add(i + 1);
    } else if (bracket && text[i] === bracket) {
      if (separator(before)) {
        for (let at = before; at < first; at++) if (!protectedAt(at)) gone.add(at);
      }
    } else if (!bracket && multiple && text[i] === ']' && !protectedAt(i)) {
      // Some books print a linked list with only the closing bracket.
      gone.add(i);
    }
  }
  return gone;
}

function footnoteDeletions(text: string, spans: readonly ReplacedSpan[], footnotes: FootnoteOmissions): number[] {
  const gone = new Set(footnotes.notes);
  const protectedAt = (i: number) => spans.some(span => i >= span.from && i < span.to);
  for (const at of footnotes.markers) if (!protectedAt(at)) gone.add(at);
  const citations = citationDeletions(text, footnotes.citations ?? [], protectedAt);
  for (const at of citations) gone.add(at);
  // An EPUB can put the brackets around a linked digit outside the link.
  // Remove the pair only when its entire content is the omitted marker.
  for (let i = 0; i < text.length;) {
    if (!gone.has(i)) { i++; continue; }
    let start = i;
    const citation = citations.has(start);
    i++;
    while (gone.has(i)) i++;
    if (start > 0 && i < text.length && markerClosing[text[start - 1]] === text[i]
      && !protectedAt(start - 1) && !protectedAt(i)) {
      start--;
      gone.add(start);
      gone.add(i);
      i++;
    }
    if ((start === 0 || text[start - 1] === ' ') && text[i] === ' ' && !protectedAt(i)) {
      gone.add(i);
      i++;
    }
    if ((i === text.length || (citation && /[.,;:!?]/.test(text[i])))
      && text[start - 1] === ' ' && !protectedAt(start - 1)) gone.add(start - 1);
  }
  return [...gone];
}

/** One preparation path, preserving user Read as and the original UTF-16 coordinates. */
export function prepareDocumentSpeech(
  text: string,
  spans: readonly ReplacedSpan[],
  options: SpeechPreparationOptions = {},
): PreparedDocumentSpeech {
  const { removed } = prepareSpeechText(text, options.stripBrackets ?? true, options.bracketPairs);
  return prepareProse(text, spans, options, removed);
}

function prepareProse(text: string, spans: readonly ReplacedSpan[], options: SpeechPreparationOptions,
  removed: number[]): PreparedDocumentSpeech {
  const bracketsRemoved = removed.length;
  const footnotes = options.footnotes;
  if (footnotes) {
    const body = new Set(footnotes.notes);
    // A skipped body can begin or end inside a sentence. Its text never reaches a voice.
    spans = spans.filter(span => {
      for (let at = span.from; at < span.to; at++) if (body.has(at)) return false;
      return true;
    });
    removed.push(...footnoteDeletions(text, spans, footnotes));
  }
  let speech = composeSpeechText(text, spans, removed);
  const cleaning: PreparedDocumentSpeech['cleaning'] = [];
  const context = options.context ?? {};
  for (const rule of options.rules ?? TEXT_CLEANING_RULES) {
    if (rule.scope.documentTypes !== 'all' && (!context.documentType || !rule.scope.documentTypes.includes(context.documentType))) continue;
    if (rule.scope.providers !== 'all' && (!context.provider || !rule.scope.providers.includes(context.provider))) continue;
    const before = removed.length;
    // Adjacent document pieces can be separated by removed brackets. Read as
    // pieces are opaque boundaries, including an empty Read as.
    for (let first = 0; first < speech.pieces.length;) {
      if (speech.pieces[first].replaced) { first++; continue; }
      let last = first;
      while (last + 1 < speech.pieces.length && !speech.pieces[last + 1].replaced) last++;
      const from = speech.pieces[first].outFrom;
      const to = speech.pieces[last].outTo;
      let piece = first;
      for (const relative of rule.remove(speech.text.slice(from, to))) {
        const at = from + relative;
        while (speech.pieces[piece].outTo <= at) piece++;
        removed.push(speech.pieces[piece].docFrom + at - speech.pieces[piece].outFrom);
      }
      first = last + 1;
    }
    if (removed.length > before) {
      cleaning.push({ id: rule.id, removed: removed.length - before });
      speech = composeSpeechText(text, spans, removed);
    }
  }
  return { ...speech, bracketsRemoved, cleaning };
}

/** Normalized document text retained on a playable subdivision of a native Segment. */
export interface SpeechSegment {
  text: string;
  openReaderOriginal?: string;
  /** Retained passage in a Segment interrupted by an EPUB Figure. */
  openReaderProseStart?: number;
  openReaderProseEnd?: number;
  /** Offset within the retained passage, or within the whole Segment. */
  openReaderOffset?: number;
  openReaderFootnotes?: FootnoteOmissions;
}

/** Long subdivisions of a passage share the same eligible Replacement matches. */
export function replacementRange(segment: SpeechSegment): ReplacementRange | undefined {
  const { openReaderProseStart: from, openReaderProseEnd: to } = segment;
  return from !== undefined && to !== undefined ? { from, to } : undefined;
}

/** Capture primitives before a worker or provider await can outlive the reader realm. */
export function snapshotSpeechSegment(segment: SpeechSegment | string): SpeechSegment {
  if (typeof segment === 'string') return { text: segment };
  const { text, openReaderOriginal, openReaderOffset } = segment;
  const input: SpeechSegment = { text, openReaderOriginal, openReaderOffset };
  if (segment.openReaderProseStart !== undefined) {
    input.openReaderProseStart = segment.openReaderProseStart;
    input.openReaderProseEnd = segment.openReaderProseEnd;
  }
  const notes = segment.openReaderFootnotes;
  if (notes) input.openReaderFootnotes = {
    markers: Array.from(notes.markers), notes: Array.from(notes.notes),
    ...(notes.citations?.length ? { citations: Array.from(notes.citations) } : {}),
  };
  return input;
}

/** Match rules on their original sentence, then express this piece's speech in its own coordinates. */
export function prepareSegmentSpeech(segment: SpeechSegment, spans: readonly ReplacedSpan[], options: SpeechPreparationOptions): PreparedDocumentSpeech {
  const { text, openReaderOffset: start, openReaderProseStart: a, openReaderProseEnd: b } = segment;
  let original = segment.openReaderOriginal;
  if (segment.openReaderFootnotes) options = { ...options, footnotes: segment.openReaderFootnotes };
  if (original === undefined) return prepareDocumentSpeech(text, spans, options);
  let full: PreparedDocumentSpeech;
  if (a !== undefined && b !== undefined) {
    // Pair brackets before projecting to the passage. A Replacement
    // crossing a Figure cannot safely contribute its Read as text.
    const { removed } = prepareSpeechText(original, options.stripBrackets ?? true, options.bracketPairs);
    original = original.slice(a, b);
    const local = spans.filter(s => s.from >= a && s.to <= b)
      .map(s => ({ ...s, from: s.from - a, to: s.to - a }));
    full = prepareProse(original, local, options, removed.filter(i => i >= a && i < b).map(i => i - a));
  } else {
    full = prepareDocumentSpeech(original, spans, options);
  }
  if (start === undefined) return full;
  const end = start + text.length;
  // addSegment trims the separating space. A replacement starting on that space belongs here.
  const ownsFrom = start > 0 && original[start - 1] === ' ' ? start - 1 : start;
  const pieces: SpeechText['pieces'] = [];
  let out = '';
  for (const piece of full.pieces) {
    const from = Math.max(start, piece.docFrom);
    const to = Math.min(end, piece.docTo);
    let speech: string;
    if (piece.replaced) {
      if (piece.docFrom < ownsFrom || piece.docFrom >= end) continue;
      speech = full.text.slice(piece.outFrom, piece.outTo);
    } else {
      if (to <= from) continue;
      speech = full.text.slice(piece.outFrom + from - piece.docFrom, piece.outFrom + to - piece.docFrom);
    }
    pieces.push({ docFrom: from - start, docTo: Math.max(from, to) - start, outFrom: out.length,
      outTo: out.length + speech.length, replaced: piece.replaced });
    out += speech;
  }
  return { ...full, text: out, pieces, changed: full.changed };
}
