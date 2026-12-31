import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pdfDocumentId } from '../../src/core/document-id/pdf';
import { capturePdfPosition, resolvePdfPosition, type PdfSegment } from '../../src/read-aloud/pdf-position';
import { pdfSegment, pdfStartIndex } from '../../src/read-aloud/pdf-position-reader';
import { createPositionSync } from '../../src/read-aloud/position-sync';
import { createDocumentPositions } from '../../src/read-aloud/document-positions';
import { entryOf, parseSharedPositions, serializeSharedPositions } from '../../src/read-aloud/xujialiu-positions-file';

const id = 'sha256:6c389f205d9c915929973615340896daf50856b1810c958f820fd891c3eecb67';
const anchor = (exact: string, prefix = '', suffix = '') => ({ exact, prefix, suffix });
const remote = (locator: string, exact = 'Go home.') => ({
  id, format: 'openreader-pdf-v1', publicationId: null, locator, anchor: anchor(exact), stamp: { at: 101, device: 'Phone' },
});
function segment(text: string, page: number, before = '', after = ''): PdfSegment {
  return { text, before, after, pageAt: () => page };
}
const resolve = (segments: (PdfSegment | null)[], exact: string, locator = 'pdf:page:2', prefix = '', suffix = '') =>
  resolvePdfPosition({ locator, anchor: anchor(exact, prefix, suffix) }, segments.keys(), i => segments[i] ?? null);

describe('PDF Positions shared with OpenReader (#670)', () => {
  it('keeps a shared-only Position through a reload with the previous reader paused', () => {
    const manager = { active: true, paused: true, activeSegment: {} };
    const shared = remote('pdf:page:2');
    const reader = {};
    const sync = createPositionSync({
      initial: [], readers: () => [reader], attachmentOf: () => ({ lib: 1, key: 'PDF' }),
      managerOf: () => manager, savedPositionOf: () => ({ pageIndex: 1, rects: [[0, 0, 1, 1]] }),
      sharedItemOf: () => shared, sharedCaptureOf: () => capturePdfPosition(segment('Earlier.', 1)),
      save() {}, retryWrites() {}, now: () => 300, error(e) { throw e; }, setTimeout() {}, clearTimeout() {},
    });
    sync.sample();
    expect(sync.list()).toEqual([]);
  });

  it('names the original PDF bytes independently of chunk boundaries', async () => {
    const bytes = readFileSync('test/fixtures/fixture-a.pdf');
    const hash = createHash('sha256');
    const parts = async function* () { yield bytes.subarray(0, 101); yield bytes.subarray(101); };
    expect(await pdfDocumentId(parts(), { update: b => hash.update(b), hex: () => hash.digest('hex') })).toBe(id);
  });

  it('sends the desktop quotation and receives a later phone position without changing the canonical shape', async () => {
    const positions = createDocumentPositions({
      identify: async () => id, device: () => 'Desk', now: () => 100,
      saveDocument() {}, saveSharedPosition() {}, error(e) { throw e; },
    });
    await positions.name(1, 'A');
    const captured = capturePdfPosition(segment('Cafe\u0301.', 2, 'Before. ', ' After.'))!;
    positions.recorded(1, 'A', captured, 100);
    expect(serializeSharedPositions(positions.list().map(entryOf))).toBe(
      `{"format":"xujialiu-positions","version":1,"items":[{"id":"${id}","format":"openreader-pdf-v1","publicationId":null,"locator":"pdf:page:2","anchor":{"exact":"Café.","prefix":"Before. ","suffix":" After."},"stamp":{"at":100,"device":"Desk"}}]}`,
    );
    expect(positions.adopt(remote('pdf:1:2:350'))).toBe(true);
    expect(positions.adopt(remote('pdf:sdt:2:4'))).toBe(false);
    const item = positions.itemFor(1, 'A')!;
    expect(item.locator).toBe('pdf:1:2:350');
    expect(resolve([segment('Go home.', 2)], item.anchor.exact, item.locator)).toBe(0);
  });

  it.each(['pdf:1:0:0', 'pdf:sdt:2:45', 'pdf:page:0'])('accepts %s', locator => {
    const raw = remote(locator);
    const json = JSON.stringify({ format: 'xujialiu-positions', version: 1, items: [raw] });
    const { entries } = parseSharedPositions(json);
    expect(entries[0].usable).toEqual(raw);
    expect(serializeSharedPositions(entries)).toBe(json);
  });

  it.each(['pdf:1:2', 'pdf:sdt:01:1', 'pdf:page:-1', 'pdf:page:00', 'pdf:1:2:9007199254740992',
    'pdf:page:9007199254740992', 'pdf:page:2\n', 'pdf:2:1:3'])('carries an unknown locator %s', locator => {
    const json = JSON.stringify({ format: 'xujialiu-positions', version: 1, items: [remote(locator)] });
    const { entries } = parseSharedPositions(json);
    expect(entries[0].usable).toBeNull();
    expect(serializeSharedPositions(entries)).toBe(json);
  });

  it('keeps at most 32 whole UTF-16 units per side and starts on the first character’s physical page', () => {
    const s = segment('Go home.', 2, '😀' + 'a'.repeat(31), 'b'.repeat(31) + '😀');
    s.pageAt = i => i < 3 ? 2 : 3;
    expect(capturePdfPosition(s)).toEqual({ format: 'openreader-pdf-v1', locator: 'pdf:page:2',
      anchor: anchor(s.text, 'a'.repeat(31), 'b'.repeat(31)) });
    s.pageAt = () => null;
    expect(capturePdfPosition(s)).toBeNull();
  });

  it('uses the complete quotation across local sentences and pages and returns the containing Segment', () => {
    const rows = [segment('Go home.', 1), segment('Earlier. Go', 2), segment('home. Later.', 3)];
    expect(resolve(rows, 'Go home.')).toBe(1);
    expect(resolve(rows, 'Go home.', 'pdf:1:2:99999')).toBe(1);
    expect(resolve(rows, 'Go home.', 'pdf:sdt:2:0')).toBe(1);
    expect(resolve(rows, 'Go home.', 'pdf:page:3')).toBeNull();
    expect(resolve([rows[1], null, rows[2]], 'Go home.')).toBeNull();
    expect(resolve([segment('We need the next page.', 2)], 'We need the next page too.')).toBeNull();
    expect(resolve([segment('Go straight home.', 2)], 'Go home.')).toBeNull();
    expect(resolve([segment('Chapter 10.', 2)], 'Chapter 1')).toBeNull();
  });

  it('requires a linked opening page for a legacy locator preceding the first character', () => {
    const later = segment('Go home.', 3);
    expect(resolve([later], later.text, 'pdf:1:2:1')).toBeNull();
    const linked = { ...later, openingPage: 2 };
    expect(resolve([linked], later.text, 'pdf:1:2:1')).toBe(0);
    expect(resolve([linked], later.text, 'pdf:page:2')).toBeNull();
  });

  it('checks every occurrence on the page, including ties within one Segment', () => {
    const rows = [segment('Echo.', 2, 'First. '), segment('Echo.', 2, 'Second. ')];
    expect(resolve(rows, 'Echo.', 'pdf:1:2:0')).toBeNull();
    expect(resolve(rows, 'Echo.', 'pdf:sdt:2:0', 'Second. ')).toBe(1);
    const both = segment('First. Echo. Second. Echo.', 2);
    expect(resolve([both], 'Echo.')).toBeNull();
    both.pageAt = at => at < 13 ? 2 : 3;
    expect(resolve([both], 'Echo.', 'pdf:page:3')).toBe(0);
    expect(resolve([both], 'Echo.', 'pdf:page:4')).toBeNull();
  });
});

describe('PDF source projection (#670)', () => {
  const mapped = (text: string, pageIndex = 2) => ({ text, sourcePosition: { pageIndex, rects: [[1, 1, 5, 6]] } });
  function native(segments: ReturnType<typeof mapped>[]) {
    return { segments, _sources: new Map(segments.map(s => [s, { chain: { text: s.text }, rawStart: 0, rawEnd: s.text.length }])) };
  }

  it('maps the precise occurrence and the capture through the native glyph span of a cross-page Segment', () => {
    const row = { ...mapped('Start. Echo. Later. Echo.'), sourcePosition: {
      ...mapped('').sourcePosition, nextPageRects: [[0, 1, 2, 3]],
    } };
    const both = { ...native([row]), getWordTextSpans: (_s: unknown, from: number) => from };
    const mapper = { textNodeSpansToSourcePosition: (from: number) => mapped('', from < 12 ? 2 : 3).sourcePosition };
    expect(pdfStartIndex(remote('pdf:page:3', 'Echo.'), both, mapper)).toBe(0);
    expect(pdfStartIndex(remote('pdf:page:4', 'Echo.'), both, mapper)).toBeNull();
    const s = pdfSegment(both, mapper, row)!;
    expect(capturePdfPosition(s)?.locator).toBe('pdf:page:2');
    expect(s.pageAt(20)).toBe(3);
  });

  it('never matches through or inside a skipped source after filtering', () => {
    const rows = [mapped('Go'), mapped('A table.'), mapped('home.')];
    const collection = native(rows);
    const filter = { original: rows, before: [0, 1, 1, 2], published: true, finish() {} };
    collection.segments = [rows[0], rows[2]];
    expect(pdfStartIndex(remote('pdf:page:2'), collection, {}, filter)).toBeNull();
    expect(pdfStartIndex(remote('pdf:page:2', 'A table.'), collection, {}, filter)).toBeNull();
    expect(pdfStartIndex(remote('pdf:page:2', 'home.'), collection, {}, filter)).toBe(2);
    Object.assign(rows[2], { openReaderFootnotes: { notes: [0, 1, 2, 3, 4] } });
    expect(pdfStartIndex(remote('pdf:page:2', 'home.'), collection, {}, filter)).toBeNull();
  });

  it('refuses a repeated quotation when the other occurrence was filtered out', () => {
    const rows = [mapped('Echo.'), mapped('Echo.')];
    const collection = native(rows);
    collection.segments = [rows[1]];
    const filter = { original: rows, before: [0, 0, 1], published: true, finish() {} };
    expect(pdfStartIndex(remote('pdf:page:2', 'Echo.'), collection, {}, filter)).toBeNull();
  });

  it('does not redirect a stronger skipped occurrence to a weaker match on the same page', () => {
    const skipped = { ...segment('Echo.', 2, 'London. '), omitted: () => true };
    const kept = segment('Echo.', 2, 'Paris. ');
    expect(resolve([skipped, kept], 'Echo.', 'pdf:page:2', 'London. ')).toBeNull();
    expect(resolve([skipped, kept], 'Echo.', 'pdf:page:2', 'Paris. ')).toBe(1);
  });

  it('checks both sides of a split word before ranking repeated PDF quotations (#672)', () => {
    const rows = [mapped('A'), mapped('I', 3)];
    const collection = native(rows);
    const item = remote('pdf:page:2', 'AI');
    const chain = { text: 'AI' };
    collection._sources.set(rows[0], { chain, rawStart: 0, rawEnd: 1 });
    collection._sources.set(rows[1], { chain, rawStart: 1, rawEnd: 2 });
    expect(pdfStartIndex(item, collection, {})).toBe(0);
    expect(pdfStartIndex(remote('pdf:page:3', 'AI'), collection, {})).toBeNull();
    const omitted = { original: rows, before: [0, 1, 1], published: true, finish() {} };
    expect(pdfStartIndex(item, { ...collection, segments: [rows[0]] }, {}, omitted)).toBeNull();

    const other = mapped('AI');
    rows.push(other);
    collection._sources.set(other, { chain: { text: 'AI' }, rawStart: 0, rawEnd: 2 });
    expect(pdfStartIndex(item, collection, {})).toBeNull();
    const filter = { original: rows, before: [0, 1, 1, 2], published: true, finish() {} };
    collection.segments = [rows[0], other];
    expect(pdfStartIndex(item, collection, {}, filter)).toBeNull();
  });

  it('keeps a real space or a different source chain between PDF words (#672)', () => {
    const rows = [mapped('A'), mapped('I')];
    const collection = native(rows);
    const item = remote('pdf:page:2', 'AI');
    const chain = { text: 'A I' };
    collection._sources.set(rows[0], { chain, rawStart: 0, rawEnd: 2 });
    collection._sources.set(rows[1], { chain, rawStart: 2, rawEnd: 3 });
    expect(pdfStartIndex(item, collection, {})).toBeNull();
    expect(pdfStartIndex(remote('pdf:page:2', 'A I'), collection, {})).toBe(0);

    collection._sources.set(rows[0], { chain: { text: 'AI' }, rawStart: 0, rawEnd: 1 });
    collection._sources.set(rows[1], { chain: { text: 'AI' }, rawStart: 1, rawEnd: 2 });
    expect(pdfStartIndex(item, collection, {})).toBeNull();
  });

  it('uses the raw chain offsets even when the same sentence occurs twice and whitespace collapsed', () => {
    const row = mapped('Go home.');
    const text = 'Go home. Then.   Go  home.  Next.';
    const collection = native([row]);
    collection._sources.set(row, { chain: { text }, rawStart: 14, rawEnd: text.indexOf('Next.') });
    expect(capturePdfPosition(pdfSegment(collection, {}, row)!)).toMatchObject({
      locator: 'pdf:page:2', anchor: anchor('Go home.', 'Go home. Then.   ', '  Next.'),
    });
  });
});
