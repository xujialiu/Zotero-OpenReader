import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { describe, expect, it, vi } from 'vitest';
import { createPositionSync } from '../../src/read-aloud/position-sync';
import { parsePositions, serializePositions } from '../../src/read-aloud/position-file';
import { createDocumentPositions } from '../../src/read-aloud/document-positions';
import { blockAtRef, captureShared } from '../../src/read-aloud/sdt-anchor';
import { createSelectionStart } from '../../src/read-aloud/selection-start';
import { createSegmentPreparation } from '../../src/read-aloud/segment-preparation';
import { loadZoteroReadAloud, voicesResponse } from './engine/zotero';

const startSource = readFileSync(new URL('../fixtures/engine/read-aloud-start-10.0.7.js', import.meta.url), 'utf8');
const first = '/6/2!/4/6', second = '/6/2!/4/8';
const selector = (value: string) => ({ type: 'FragmentSelector', value: 'epubcfi(' + value + ')' });
const list = '<dl>\n<dt>Blue</dt>\n<dd><p>A color.</p></dd>\n<dt>Red</dt>\n<dd><p>Another color.</p></dd>\n</dl>';
const block = (path: string, text: string, type = 'paragraph') => ({ anchor: { selectorMap: path }, content: [{ text }], type });
const point = (path: string, text: string) => selector(path + '/1,:0,:' + text.length);
const oldList = (path: string, partial = false) => ({
  block: block(path, '\nBlue\n\nRed\n'), text: partial ? 'Red' : 'Blue Red',
  src: selector(path + (partial ? ',/6/1:0,/9:1' : ',/1:0,/9:1')), offset: partial ? 7 : 0,
});
const intro = { block: block('/6/2!/4/4', 'Intro.'), text: 'Intro.', src: point('/6/2!/4/4', 'Intro.'), offset: 0 };
const top = { block: block('/6/2!/4/2', 'Top.'), text: 'Top.', src: point('/6/2!/4/2', 'Top.'), offset: 0 };
const att = { lib: 1, key: 'TEST0001' };
const error = (e: unknown) => { throw e; };

// Cross the sampler and serialized row boundary, including the companion captured
// at the same stamp. A waiting Highlight is deliberately separate from savedPosition.
type Closing = 'waiting' | 'pausedSkip' | 'playing';
async function closeAt(old: typeof intro, closing: Closing) {
  const documents = createDocumentPositions({
    identify: async () => 'sha256:' + 'a'.repeat(64), now: () => 1, saveDocument() {}, saveSharedPosition() {},
    device: () => 'desk', error,
  });
  await documents.name(att.lib, att.key);
  const reader = {};
  let active = closing === 'pausedSkip' ? intro : old;
  const manager = { active: true, paused: false, activeSegment: { sourcePosition: active.src } as { sourcePosition: typeof intro.src } | null };
  const previous = createPositionSync({
    initial: [], readers: () => [reader], attachmentOf: () => att, managerOf: () => manager,
    savedPositionOf: () => active.src, now: () => 2, save() {}, retryWrites() {}, setTimeout() {}, clearTimeout() {}, error,
    sharedCaptureOf: () => captureShared(blockAtRef({ content: [active.block] }, [0])!, {
      text: active.text, start: [0, 0, active.offset], end: [0, 0, active.block.content[0].text.length],
    }),
    recordedShared: (_, capture, ts, confirm) => documents.recorded(att.lib, att.key, capture, ts, confirm),
  });
  previous.sample();
  if (closing === 'waiting') manager.activeSegment = null;
  if (closing === 'pausedSkip') {
    manager.paused = true;
    active = old;
    manager.activeSegment = { sourcePosition: old.src };
  }
  previous.captureClose(reader);
  const [entry] = parsePositions(serializePositions(previous.list()));
  const item = documents.itemFor(att.lib, att.key)!;
  expect(item.stamp.at).toBe(entry.ts);
  return { entry, item };
}

async function open(long: boolean, filtered = false) {
  const content = [top.block, intro.block, ...[first, second].flatMap(path => [
    block(path + '/2', 'Blue'), block(path + '/4/2', 'A color.'), block(path + '/6', 'Red'), block(path + '/8/2', 'Another color.'),
  ])];
  if (filtered) content[1] = { ...content[1], type: 'table' };
  if (long) while (content.length < 128) content.push(block('/6/2!/4/' + (2 * content.length + 2), 'Tail.'));
  const doc = new DOMParser().parseFromString('<html><head/><body><p>Top.</p><p>Intro.</p>' + list + list + '</body></html>', 'application/xhtml+xml');
  const book = { spine: { spineItems: [{ cfiBase: '/6/2[chapter]', document: doc }] } };
  function build() {
    const segments = content.map((b, i) => {
      const text = b.content[0].text;
      return { text, position: { start: [i, 0, 0], end: [i, 0, text.length] },
        sourcePosition: point(b.anchor.selectorMap, text), anchor: 'paragraphStart' };
    });
    return { segments, getSegmentTextSpans: (s: typeof segments[number]) => [{ block: content[s.position.start[0]], blockRef: [s.position.start[0]] }] };
  }
  const mapper = {
    sourceToSDTPosition(target: any) {
      return build().segments.find(s => s.sourcePosition.value === target.value)?.position ?? null;
    },
  };
  const NativeReader = new Function('sdt_segments_getSDTLang', 'sdt_segments_buildSDTReadAloudSegments',
    startSource + '\nreturn NativeStartReader;')(() => 'en', build);
  class Reader extends NativeReader {
    _type = 'epub';
    _primaryView = { book };
    _sdt = { structure: { content }, mapper };
    async _loadSDT() { return this._sdt; }
    _materializeSourcePositions() {}
    _findFirstVisibleSegmentIndex() { return 1; }
    _findReadAloudStartIndex(segments: any[], target: any) {
      const pos = mapper.sourceToSDTPosition(target);
      return pos ? segments.findIndex(s => s.position.start[0] === pos.start[0]) : null;
    }
    toggleReadAloudPopup() { this._readAloudManager.deactivate(); }
  }
  const ir = new Reader();
  const reader = { _internalReader: ir, _iframeWindow: { Promise } };
  const { ReadAloudManager } = loadZoteroReadAloud();
  let request: Promise<void>;
  const manager = ir._readAloudManager = new ReadAloudManager({
    remoteInterface: { getVoices: async () => ({ voices: voicesResponse(['system::test']) }) },
    onStateChange() {}, onSetVoice() {}, onRequestSegments: () => { request = ir._requestReadAloudSegments(); },
  });
  const published: number[] = [];
  manager._createController = () => published.push(manager._backwardStopIndex ?? 0);
  await manager.loadVoices(true);
  manager.setLanguage('en');
  ir._state = { readAloudState: {} };
  const selection = createSelectionStart({ error });
  const prep = createSegmentPreparation({
    error, buildBatchedSegments: async () => build() as any, skipEpubTables: () => filtered,
    readerPromise: (_r, executor) => new Promise(resolve => executor(resolve)),
    lazy: { prepare: async () => true, index: async () => {}, dispose() {} },
  });
  selection.attach(reader);
  prep.attach(reader);
  const missed = vi.fn();
  async function play(target?: object) {
    if (target) manager.setTargetPosition(target);
    manager.activate();
    await request;
  }
  async function resume(old: typeof intro, evidence: 'ok' | 'missing' | 'wrong' | 'stale' | 'other' | 'replaced' = 'ok', closing: Closing = 'waiting') {
    const { entry, item } = await closeAt(old, closing);
    const target = entry.pos as object;
    selection.markStoredTarget(target);
    const stamp = evidence === 'stale' ? item.stamp.at - 1 : item.stamp.at;
    const paired = () => {
      if (evidence === 'missing' || stamp !== entry.ts) return null;
      if (evidence === 'wrong') return { ...item, anchor: { exact: 'Blue' } };
      return evidence === 'other' ? { ...item, locator: 'epubcfi(' + second + ')' } : item;
    };
    expect(prep.markEpubResume(reader, target, { current: () => evidence !== 'replaced', paired, missed })).toBe(true);
    await play(target);
    expect(entry.pos).toEqual(old.src);
  }
  return { ir, manager, reader, prep, missed, published, play, resume, build, doc };
}

describe.each([false, true])('older EPUB Positions (#696), batched=%s', long => {
  it.each([[first, false, 2], [second, false, 6], [first, true, 4]] as const)(
    'resumes in the saved list %s, partial=%s', async (path, partial, expected) => {
      const f = await open(long);
      await f.resume(oldList(path, partial));
      expect(f.published).toEqual([expected]);
      expect(f.missed).not.toHaveBeenCalled();
    });
  it.each(['missing', 'wrong', 'other', 'stale', 'replaced'] as const)('stops before publication with %s evidence', async evidence => {
    const f = await open(long);
    await f.resume(oldList(first), evidence);
    expect(f.published).toEqual([]);
    expect(f.manager.active).toBe(false);
    expect(f.missed).toHaveBeenCalledOnce();
  });
  it.each(['pausedSkip', 'playing'] as const)('takes the last published Position on close (%s)', async closing => {
    const f = await open(long);
    await f.resume(oldList(second, true), 'ok', closing);
    expect(f.published).toEqual([8]);
  });
  it('maps through omissions before the list', async () => {
    const f = await open(long, true);
    await f.resume(oldList(second));
    expect(f.published).toEqual([5]);
  });
  it('distinguishes an unmappable ordinary Position from a valid start at zero', async () => {
    const missing = await open(long);
    await missing.resume({ ...intro, src: point('/6/2!/4/999', intro.text) });
    expect(missing.published).toEqual([]);
    expect(missing.missed).toHaveBeenCalledOnce();
    const valid = await open(long);
    await valid.resume(top, 'missing');
    expect(valid.published).toEqual([0]);
    expect(valid.missed).not.toHaveBeenCalled();
  });
  it('leaves nearby prose and the first visible start alone', async () => {
    const f = await open(long);
    await f.resume(intro, 'missing');
    expect(f.published).toEqual([1]);
    const fresh = await open(long);
    await fresh.play();
    expect(fresh.published).toEqual([1]);
  });
  it('lets a newer selection override a pending resume', async () => {
    const f = await open(long);
    f.ir._lastView = { getSelectionPosition: () => intro.src };
    await f.resume(oldList(first), 'missing');
    expect(f.manager.targetPosition).toBeNull();
    expect(f.published).toEqual([1]);
    expect(f.missed).not.toHaveBeenCalled();
  });
  it('refuses ambiguous new blocks and mismatched source coordinates', async () => {
    const duplicate = await open(long);
    duplicate.ir._sdt.structure.content.push(block(first + '/2', 'Blue'));
    await duplicate.resume(oldList(first));
    expect(duplicate.published).toEqual([]);
    expect(duplicate.missed).toHaveBeenCalledOnce();
    const conflict = await open(long);
    const original = conflict.ir._sdt.mapper.sourceToSDTPosition;
    conflict.ir._sdt.mapper.sourceToSDTPosition = target => target.value.includes('/6/2!/4/6/2/1,')
      ? original(intro.src) : original(target);
    await conflict.resume(oldList(first));
    expect(conflict.published).toEqual([]);
    expect(conflict.missed).toHaveBeenCalledOnce();
  });
  it('refuses missing list structure even when the same words occur nearby', async () => {
    const f = await open(long);
    const element = f.doc.getElementsByTagName('dl')[0];
    element.parentNode!.replaceChild(f.doc.createElement('div'), element);
    await f.resume(oldList(first));
    expect(f.published).toEqual([]);
    expect(f.missed).toHaveBeenCalledOnce();
  });
  it('does not cancel or notify for an unmarked active Jump', async () => {
    const f = await open(long);
    await f.play();
    expect(f.ir._findReadAloudStartIndex(f.manager.segments, oldList(first).src)).toBeNull();
    expect(f.manager.active).toBe(true);
    expect(f.missed).not.toHaveBeenCalled();
  });
  it('keeps the previous list when an incoming Position misses during active reading', async () => {
    const f = await open(long);
    await f.play();
    const target = oldList(second).src;
    f.prep.markEpubResume(f.reader, target, { current: () => true, paired: () => null, missed: f.missed });
    expect(f.ir._findReadAloudStartIndex(f.manager.segments, target)).toBeNull();
    expect(f.manager.active).toBe(true);
    expect(f.missed).toHaveBeenCalledOnce();
  });
  it('only recovers the marked upgrade lookup and leaves an unsafe end to its caller', async () => {
    const f = await open(long);
    await f.play();
    const old = oldList(second);
    const lookup = () => f.ir._findReadAloudStartIndex(f.manager.segments, old.src);
    expect(lookup()).toBeNull();
    f.prep.markEpubTarget(f.reader, old.src, old.text);
    expect(lookup()).toBe(6);
    expect(lookup()).toBeNull();
    f.prep.markEpubTarget(f.reader, old.src, 'Red');
    expect(lookup()).toBeNull();
    expect(f.manager.active).toBe(true);
    expect(f.missed).not.toHaveBeenCalled();
  });
});
