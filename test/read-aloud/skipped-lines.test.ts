import { describe, expect, it, vi } from 'vitest';
import {
  COLUMN_TOLERANCE_PT,
  MAX_LINE_CHARS,
  MAX_LINE_HEIGHT_PT,
  MIN_LINE_CHARS,
  MIN_LINE_WORDS,
  blockText,
  createSkippedLines,
  endsMidSentence,
  findSkippedLines,
  furnitureKey,
  looksLikeProse,
  restoreSkippedLines,
  type BlockLike,
  type SkippedLinesDeps,
} from '../../src/read-aloud/skipped-lines';

/**
 * The owner's manuscript as Zotero's document worker structured it,
 * measured live on 2026-09-10 (issue #87): blocks 13, 15, 16 and 17 carry
 * their measured rects, texts and links; block 16 is the line the
 * classifier threw out — `flowClass: 'excluded'`, no `previousPart`, no
 * `nextPart` — while block 15's chain jumps over it to 17. Everything
 * else in the array is filler with the same shape. Rects are
 * `[pageIndex, x0, y0, x1, y1]` in PDF points, y up, on 792 pt pages.
 */
const TAIL_15 = 'Sampson et al. report that 60% of the myopia studies they reviewed, all published after';
const LINE_16 = '2023, had not. The omission matters most in myopia, in which the exposure of interest,';
const LINE_17 = 'axial elongation, is also the source of the error.';

function block(over: Partial<BlockLike> & { texts?: string[] }): BlockLike {
  const { texts, ...rest } = over;
  return { type: 'paragraph', flowClass: 'body', content: (texts ?? ['']).map((text) => ({ text })), ...rest } as BlockLike;
}

/** Zotero's pack with the lost line at index 16: 13 filler blocks, then the four measured ones and one more paragraph. */
function manuscript(): BlockLike[] {
  const filler: BlockLike[] = [];
  for (let i = 0; i < 13; i++) {
    filler.push(block({ pageRects: [[0, 90.02, 700 - i * 40, 522.1, 712 - i * 40]], texts: [`Filler paragraph number ${i} of the first page, ending with a period.`] }));
  }
  return [
    ...filler,
    // 13: the heading of the main text, rightly excluded
    block({ flowClass: 'excluded', pageRects: [[1, 90.02, 706.22, 158.99, 716.94]], texts: ['MAIN TEXT'] }),
    // 14: a heading below it
    block({ type: 'heading', pageRects: [[1, 90.02, 680, 200, 692]], texts: ['Introduction'] }),
    // 15: the paragraph that runs to the foot of page 2 and on
    block({
      nextPart: [17],
      pageRects: [[1, 90.02, 85.15, 522.1, 468.71]],
      texts: ['An OCT instrument scans a fixed angle, so the size of what it images depends on the axial length. ', TAIL_15],
    }),
    // 16: the first line of page 3, thrown out
    block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: [LINE_16] }),
    // 17: the second line, where the chain lands
    block({ previousPart: [15], pageRects: [[2, 90.02, 685.58, 315.13, 696.5]], texts: [LINE_17] }),
    // 18: the next paragraph
    block({ pageRects: [[2, 90.02, 600, 522.1, 672]], texts: ['Uncorrected images nevertheless remain common in the literature of the field.'] }),
  ];
}

describe('blockText, endsMidSentence, looksLikeProse, furnitureKey', () => {
  it('joins the text nodes of a leaf block and ignores what is not text', () => {
    expect(blockText(block({ texts: ['abc ', 'def'] }))).toBe('abc def');
    expect(blockText({ content: [{ text: 'a' }, {}, { text: 3 }, null, { text: 'b' }] } as any)).toBe('ab');
    expect(blockText({} as any)).toBe('');
    expect(blockText(null as any)).toBe('');
  });

  it('knows a sentence that stops short of its end', () => {
    expect(endsMidSentence(TAIL_15)).toBe(true);
    expect(endsMidSentence(LINE_16)).toBe(true);
    expect(endsMidSentence('… were five times more bank')).toBe(true);
    expect(endsMidSentence('The end.')).toBe(false);
    expect(endsMidSentence('Really?')).toBe(false);
    expect(endsMidSentence('Stop!')).toBe(false);
    expect(endsMidSentence('He said “no.”')).toBe(false);
    expect(endsMidSentence('(see below.)  ')).toBe(false);
    expect(endsMidSentence('and so on…')).toBe(false);
    expect(endsMidSentence('')).toBe(false);
  });

  it('takes prose and refuses furniture', () => {
    expect(looksLikeProse(LINE_16)).toBe(true);
    expect(looksLikeProse('4,565. By the beginning of the 1980s, there were five times more bank')).toBe(true);
    expect(looksLikeProse("subject's axial length to that assumed by the system (24.46mm). Also eyes with longer")).toBe(true);
    // Too short, or too few words however long
    expect(looksLikeProse('MAIN TEXT')).toBe(false);
    expect(looksLikeProse('2023, had not.')).toBe(false);
    expect(looksLikeProse('supplementary information available online')).toBe(false);
    expect(looksLikeProse('one two three four five six seven')).toBe(true);
    expect(MIN_LINE_CHARS).toBe(30);
    // Addresses of any kind
    expect(looksLikeProse('downloaded from https://iovs.arvojournals.org on 2026-09-10 by a reader of the journal')).toBe(false);
    expect(looksLikeProse('see www.example.org for the supplementary material of this article and more')).toBe(false);
    expect(looksLikeProse('doi: 10.1167/iovs.65.4.12 published online by the association for research in vision')).toBe(false);
    expect(looksLikeProse('correspondence to the first author at someone@example.edu who will answer for the group')).toBe(false);
    // Mostly capitals
    expect(looksLikeProse('INVESTIGATIVE OPHTHALMOLOGY AND VISUAL SCIENCE, VOLUME 65, ISSUE 4, APRIL')).toBe(false);
    expect(MIN_LINE_WORDS).toBe(5);
  });

  it('masks digits and whitespace so a running head matches itself on every page', () => {
    expect(furnitureKey('Liu et al.  · Axial length · 3')).toBe(furnitureKey('Liu et al. · Axial length · 14'));
    expect(furnitureKey('Page 3 of 12')).toBe('page # of #');
    expect(furnitureKey(LINE_16)).not.toBe(furnitureKey(LINE_17));
  });
});

describe('findSkippedLines', () => {
  it("finds the manuscript's block 16 between 15 and 17, on page 3, above the line the chain lands on", () => {
    expect(findSkippedLines(manuscript())).toEqual([{ index: 16, after: 15, before: 17, page: 2, text: LINE_16 }]);
  });

  it('leaves the MAIN TEXT heading alone: not prose, no chain jumps it', () => {
    const lines = findSkippedLines(manuscript());
    expect(lines.map((l) => l.index)).not.toContain(13);
  });

  it('refuses a running head, whose digit-masked text is on another page', () => {
    const content = manuscript();
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['liu and colleagues, axial length and the magnification of an angiogram, page 3'] });
    content[13] = block({ flowClass: 'excluded', pageRects: [[1, 90.02, 706.22, 521.75, 717.14]], texts: ['liu and colleagues, axial length and the magnification of an angiogram, page 2'] });
    expect(findSkippedLines(content)).toEqual([]);
  });

  it('refuses a footnote address and a title-case banner', () => {
    const content = manuscript();
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['downloaded from https://example.org/journal on 2026-09-10 for personal use only'] });
    expect(findSkippedLines(content)).toEqual([]);
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['Copyright 2026 The Authors. Published by the Association for Research in Vision'] });
    expect(findSkippedLines(content)).toEqual([]);
  });

  it("refuses a line on the chain's first page, one below the landing block, and one in another column", () => {
    const content = manuscript();
    // A footnote at the foot of page 2, under block 15
    content[16] = block({ flowClass: 'excluded', pageRects: [[1, 90.02, 60, 521.75, 71]], texts: [LINE_16] });
    expect(findSkippedLines(content)).toEqual([]);
    // Under block 17 on page 3
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 500, 521.75, 511]], texts: [LINE_16] });
    expect(findSkippedLines(content)).toEqual([]);
    // The right column of a two-column page
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02 + COLUMN_TOLERANCE_PT + 200, 706.22, 521.75, 717.14]], texts: [LINE_16] });
    expect(findSkippedLines(content)).toEqual([]);
  });

  it('refuses a block that is not a single short line, or not a paragraph, or not a leaf', () => {
    const content = manuscript();
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 680, 521.75, 717.14]], texts: [LINE_16] });
    expect(MAX_LINE_HEIGHT_PT).toBe(24);
    expect(findSkippedLines(content)).toEqual([]);
    content[16] = block({
      flowClass: 'excluded',
      pageRects: [
        [2, 90.02, 706.22, 521.75, 717.14],
        [2, 90.02, 690, 521.75, 701],
      ],
      texts: [LINE_16],
    });
    expect(findSkippedLines(content)).toEqual([]);
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['word '.repeat(MAX_LINE_CHARS / 5 + 1) + 'more'] });
    expect(findSkippedLines(content)).toEqual([]);
    content[16] = block({ type: 'heading', flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: [LINE_16] });
    expect(findSkippedLines(content)).toEqual([]);
    content[16] = { type: 'list', flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], content: [block({ texts: [LINE_16] })] } as any;
    expect(findSkippedLines(content)).toEqual([]);
  });

  it('needs a join to prove the line belongs: either end of it', () => {
    // The first page's paragraph ends with a period and the line starts a capital: nothing proves it
    const content = manuscript();
    content[15] = block({ nextPart: [17], pageRects: [[1, 90.02, 85.15, 522.1, 468.71]], texts: ['Sampson et al. report that most of the myopia studies had not corrected it.'] });
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['The omission matters most in myopia, in which the exposure of interest is the error.'] });
    content[17] = block({ previousPart: [15], pageRects: [[2, 90.02, 685.58, 315.13, 696.5]], texts: ['Axial elongation is also the source of the error.'] });
    expect(findSkippedLines(content)).toEqual([]);
    // The line's own end runs into a lowercase landing block that the first page's period cannot explain: restored
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['The omission matters most in myopia, in which the exposure of interest,'] });
    content[17] = block({ previousPart: [15], pageRects: [[2, 90.02, 685.58, 315.13, 696.5]], texts: [LINE_17] });
    expect(findSkippedLines(content).map((l) => l.index)).toEqual([16]);
    // The same landing block after a first page that ends mid-sentence: Zotero's own join explains it, the line is not proven
    content[15] = block({ nextPart: [17], pageRects: [[1, 90.02, 85.15, 522.1, 468.71]], texts: [TAIL_15] });
    expect(findSkippedLines(content)).toEqual([]);
    // The first page ends mid-sentence and the line starts lowercase, though it ends a sentence and the landing block starts a new one
    content[15] = block({ nextPart: [17], pageRects: [[1, 90.02, 85.15, 522.1, 468.71]], texts: [TAIL_15] });
    content[16] = block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['2023, had not corrected their measurements for the axial length of the eye.'] });
    content[17] = block({ previousPart: [15], pageRects: [[2, 90.02, 685.58, 315.13, 696.5]], texts: ['The omission matters most in myopia.'] });
    expect(findSkippedLines(content).map((l) => l.index)).toEqual([16]);
  });

  it('takes two lines between the same two blocks, in order, and a jump within a page', () => {
    const content = manuscript();
    content.splice(16, 1,
      block({ flowClass: 'excluded', pageRects: [[2, 90.02, 720, 521.75, 731]], texts: ['2023, had not. The omission matters most in myopia, in which the exposure of'] }),
      block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['interest, the elongation of the eye along its axis over the years of growth,'] }),
    );
    content[15] = block({ nextPart: [18], pageRects: [[1, 90.02, 85.15, 522.1, 468.71]], texts: [TAIL_15] });
    content[18] = block({ previousPart: [15], pageRects: [[2, 90.02, 685.58, 315.13, 696.5]], texts: [LINE_17] });
    expect(findSkippedLines(content).map((l) => [l.index, l.after, l.before])).toEqual([
      [16, 15, 18],
      [17, 15, 18],
    ]);
  });

  it('does nothing on a structure that is not a PDF, is empty, or has no chain', () => {
    expect(findSkippedLines(manuscript(), { processor: { type: 'epub' } })).toEqual([]);
    expect(findSkippedLines(manuscript(), { processor: { type: 'pdf' } })).toHaveLength(1);
    expect(findSkippedLines([])).toEqual([]);
    expect(findSkippedLines(null as any)).toEqual([]);
    const content = manuscript();
    delete content[15].nextPart;
    delete content[17].previousPart;
    expect(findSkippedLines(content)).toEqual([]);
  });
});

describe('restoreSkippedLines', () => {
  it('relinks the chain through the line and gives it the body flow, with refs made by the caller', () => {
    const content = manuscript();
    const made: unknown[] = [];
    const makeRef = (ref: number[]) => {
      const copy = [...ref];
      made.push(copy);
      return copy;
    };
    expect(restoreSkippedLines(content, findSkippedLines(content), makeRef)).toBe(1);
    expect(content[15].nextPart).toEqual([16]);
    expect(content[16].previousPart).toEqual([15]);
    expect(content[16].nextPart).toEqual([17]);
    expect(content[17].previousPart).toEqual([16]);
    expect(content[16].flowClass).toBe('body');
    expect(made).toHaveLength(4);
    // A second pass finds nothing: the line is in the flow now
    expect(findSkippedLines(content)).toEqual([]);
    expect(restoreSkippedLines(content, findSkippedLines(content), makeRef)).toBe(0);
  });

  it('chains two lines in order', () => {
    const content = manuscript();
    content.splice(16, 1,
      block({ flowClass: 'excluded', pageRects: [[2, 90.02, 720, 521.75, 731]], texts: ['2023, had not. The omission matters most in myopia, in which the exposure of'] }),
      block({ flowClass: 'excluded', pageRects: [[2, 90.02, 706.22, 521.75, 717.14]], texts: ['interest, the elongation of the eye along its axis over the years of growth,'] }),
    );
    content[15] = block({ nextPart: [18], pageRects: [[1, 90.02, 85.15, 522.1, 468.71]], texts: [TAIL_15] });
    content[18] = block({ previousPart: [15], pageRects: [[2, 90.02, 685.58, 315.13, 696.5]], texts: [LINE_17] });
    expect(restoreSkippedLines(content, findSkippedLines(content), (r) => [...r])).toBe(2);
    expect(content[15].nextPart).toEqual([16]);
    expect(content[16].previousPart).toEqual([15]);
    expect(content[16].nextPart).toEqual([17]);
    expect(content[17].previousPart).toEqual([16]);
    expect(content[17].nextPart).toEqual([18]);
    expect(content[18].previousPart).toEqual([17]);
  });
});

/** A reader tab the way the module sees it: the internal reader's class owns `_loadSDT`, which resolves the structure. */
function fakeReader(structure: unknown, opts: { fail?: boolean } = {}) {
  class Reader {
    _sdt: unknown = null;
    async _loadSDT() {
      if (opts.fail) throw new Error('no pack');
      if (!this._sdt && structure) this._sdt = { structure, mapper: {} };
      return this._sdt;
    }
  }
  const internal = new Reader();
  return { reader: { _internalReader: internal, _iframeWindow: {} }, internal, Reader };
}

function deps(over: Partial<SkippedLinesDeps> = {}): SkippedLinesDeps & { errors: unknown[]; lines: string[] } {
  const errors: unknown[] = [];
  const lines: string[] = [];
  return {
    enabled: () => true,
    error: (e) => errors.push(e),
    debug: (m) => lines.push(m),
    errors,
    lines,
    ...over,
  };
}

describe('createSkippedLines', () => {
  it('keeps the paragraph boundary after a Chinese stop on the first and cached loads (#420)', async () => {
    const content = [
      block({ texts: ['试验到此结束。'], pageRects: [[0, 40, 652, 460, 662]] }),
      block({ texts: ['(1) 请核对结果。'], pageRects: [[0, 40, 623, 460, 633]] }),
    ];
    const { reader, internal } = fakeReader({ content });
    const repair = createSkippedLines(deps({ joinEnabled: () => true }));
    expect(repair.attach(reader)).toBe(true);
    for (let load = 0; load < 2; load++) {
      await internal._loadSDT();
      expect(content[0].nextPart).toBeUndefined();
      expect(content[1].previousPart).toBeUndefined();
      expect(repair.inspect(reader)).toMatchObject({ joined: [], restored: [] });
    }
  });

  it('recognizes a sentence end before an excluded first line continuing into the next block (#420)', () => {
    const content = manuscript();
    content[15].content = [{ text: '第一项试验已经结束。」' }];
    content[16].content = [{ text: 'The following section explains how we measured' }];
    expect(findSkippedLines(content)).toMatchObject([{ index: 16, after: 15, before: 17 }]);
  });

  it("shadows _loadSDT on the reader's prototype and repairs the structure it resolves, once", async () => {
    const structure = { metadata: { processor: { type: 'pdf' } }, content: manuscript() };
    const { reader, internal, Reader } = fakeReader(structure);
    const d = deps();
    const skipped = createSkippedLines(d);
    expect(skipped.attach(reader)).toBe(true);
    expect(skipped.attach(reader)).toBe(true);
    expect(skipped.patchCounts()).toEqual({ total: 1, live: 1 });
    const sdt = await internal._loadSDT();
    expect(sdt).toBe(internal._sdt);
    expect(structure.content[15].nextPart).toEqual([16]);
    expect(structure.content[16].flowClass).toBe('body');
    expect(d.lines).toEqual([
      'skipped lines attached to a reader',
      `skipped line restored on page 3: "${LINE_16}" (86 chars) between blocks 15 and 17`,
    ]);
    // Cached by Zotero: the second call resolves the same object and finds nothing more to do
    expect(await internal._loadSDT()).toBe(sdt);
    expect(d.lines).toHaveLength(2);
    expect(skipped.inspect(reader)).toMatchObject({
      patched: true,
      enabled: true,
      loaded: true,
      excluded: 1,
      restored: [{ index: 16, after: 15, before: 17, page: 2, chars: 86, head: LINE_16.slice(0, 60) }],
    });
    skipped.dispose();
    expect(Object.prototype.hasOwnProperty.call(Reader.prototype, '_loadSDT')).toBe(true);
    expect(skipped.patchCounts()).toEqual({ total: 0, live: 0 });
  });

  it('leaves the structure alone while the switch is off, and reports so', async () => {
    const structure = { metadata: { processor: { type: 'pdf' } }, content: manuscript() };
    const { reader, internal } = fakeReader(structure);
    const d = deps({ enabled: () => false });
    const skipped = createSkippedLines(d);
    skipped.attach(reader);
    await internal._loadSDT();
    expect(structure.content[15].nextPart).toEqual([17]);
    expect(structure.content[16].flowClass).toBe('excluded');
    expect(d.lines).toEqual(['skipped lines attached to a reader']);
    expect(skipped.inspect(reader)).toMatchObject({ patched: true, enabled: false, loaded: true, restored: [] });
  });

  it('passes a missing structure and a failure through, and logs a throw of its own without breaking the load', async () => {
    const none = fakeReader(null);
    const skipped = createSkippedLines(deps());
    skipped.attach(none.reader);
    expect(await none.internal._loadSDT()).toBeNull();
    const failing = fakeReader({ content: manuscript() }, { fail: true });
    skipped.attach(failing.reader);
    await expect(failing.internal._loadSDT()).rejects.toThrow('no pack');
    // A structure whose content throws when read
    const trap = { content: new Proxy([], { get: () => { throw new Error('trap'); } }) };
    const trapped = fakeReader(trap);
    const d = deps();
    const s2 = createSkippedLines(d);
    s2.attach(trapped.reader);
    expect(await trapped.internal._loadSDT()).toBe(trapped.internal._sdt);
    expect(d.errors).toHaveLength(1);
  });

  it('builds the returned promise and the refs in the reader through the deps', async () => {
    const structure = { content: manuscript() };
    const { reader, internal } = fakeReader(structure);
    const readerPromise = vi.fn((_reader: unknown, executor: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => void) => new Promise(executor));
    const exportTo = vi.fn((_reader: unknown, fn: (...a: any[]) => any) => fn);
    const cloneInto = vi.fn((_reader: unknown, value: unknown) => structuredClone(value));
    const skipped = createSkippedLines(deps({ readerPromise, exportTo, cloneInto }));
    skipped.attach(reader);
    expect(await internal._loadSDT()).toBe(internal._sdt);
    expect(readerPromise).toHaveBeenCalledTimes(1);
    expect(exportTo).toHaveBeenCalled();
    expect(cloneInto).toHaveBeenCalledTimes(4);
    expect(structure.content[16].nextPart).toEqual([17]);
  });

  it('does not attach without an internal reader or a _loadSDT, and inspects a reader it has not patched', () => {
    const skipped = createSkippedLines(deps());
    expect(skipped.attach({})).toBe(false);
    expect(skipped.attach({ _internalReader: {} })).toBe(false);
    expect(skipped.inspect({ _internalReader: {} })).toMatchObject({ patched: false, loaded: false, restored: [] });
    expect(skipped.inspect(null)).toMatchObject({ patched: false });
  });
});

describe('createSkippedLines with the paragraph join (issue #104)', () => {
  /** The manuscript with its page-3 paragraph cut mid-sentence: block 17 stops at "source of", block 18 carries on in lowercase. */
  function cut(): BlockLike[] {
    const content = manuscript();
    content[17] = block({ previousPart: [15], pageRects: [[2, 90.02, 685.58, 315.13, 696.5]], texts: ['axial elongation, is also the source of'] });
    content[18] = block({ pageRects: [[2, 90.02, 600, 522.1, 672]], texts: ['the error. Uncorrected images nevertheless remain common in the literature of the field.'] });
    return content;
  }

  it('joins the cut paragraph after the restore, links it through the deps and reports it', async () => {
    const structure = { metadata: { processor: { type: 'pdf' } }, content: cut() };
    const { reader, internal } = fakeReader(structure);
    const cloneInto = vi.fn((_reader: unknown, value: unknown) => structuredClone(value));
    const d = deps({ joinEnabled: () => true, cloneInto });
    const skipped = createSkippedLines(d);
    skipped.attach(reader);
    await internal._loadSDT();
    expect(structure.content[16].nextPart).toEqual([17]);
    expect(structure.content[17].nextPart).toEqual([18]);
    expect(structure.content[18].previousPart).toEqual([17]);
    expect(cloneInto).toHaveBeenCalledTimes(6);
    expect(d.lines).toHaveLength(3);
    expect(d.lines[2]).toMatch(/^paragraph parts joined on page 3: "…[^"]+source of" \+ "the error\. Uncorrected[^"]*" \(blocks 17 and 18\)$/);
    expect(skipped.inspect(reader)).toMatchObject({ joinEnabled: true, joined: [{ after: 17, before: 18, page: 2 }] });
    // Cached by Zotero: the second load finds the pair linked and joins nothing more
    await internal._loadSDT();
    expect(d.lines).toHaveLength(3);
  });

  it('leaves the paragraphs alone while the second switch is off or absent, and says so', async () => {
    for (const over of [{ joinEnabled: () => false }, {}]) {
      const structure = { metadata: { processor: { type: 'pdf' } }, content: cut() };
      const { reader, internal } = fakeReader(structure);
      const skipped = createSkippedLines(deps(over));
      skipped.attach(reader);
      await internal._loadSDT();
      expect(structure.content[17].nextPart).toBeUndefined();
      expect(structure.content[16].flowClass).toBe('body');
      expect(skipped.inspect(reader)).toMatchObject({ joinEnabled: false, joined: [] });
    }
  });
});

it('restores a line exposed by a new part link before the first reading (#382)', async () => {
  const content = manuscript();
  delete content[15].nextPart;
  delete content[17].previousPart;
  const { reader, internal } = fakeReader({ content });
  const repair = createSkippedLines(deps({ joinEnabled: () => true }));
  repair.attach(reader);
  await internal._loadSDT();
  expect(content[15].nextPart).toEqual([16]);
  expect(content[16].flowClass).toBe('body');
  expect(content[17].previousPart).toEqual([16]);
  const original = structuredClone(content);
  await internal._loadSDT();
  expect(content).toEqual(original);
});

it('keeps both repair settings for the lifetime of the open reader (#382)', async () => {
  let enabled = false;
  const repair = createSkippedLines(deps({ enabled: () => enabled, joinEnabled: () => enabled }));
  const content = manuscript();
  const a = fakeReader({ content });
  repair.attach(a.reader);
  await a.internal._loadSDT();
  enabled = true;
  await a.internal._loadSDT();
  expect(content[16].flowClass).toBe('excluded');
  const fresh = manuscript();
  const b = fakeReader({ content: fresh });
  repair.attach(b.reader);
  await b.internal._loadSDT();
  expect(fresh[16].flowClass).toBe('body');
});

describe('cooperative PDF repairs (#666)', () => {
  function book() {
    const content = manuscript();
    // One existing chain, then a join that supplies the missing evidence
    // for a second restore. Keep the two lines distinct across pages.
    content.push(
      block({ texts: [TAIL_15], pageRects: [[3, 90, 60, 520, 71]] }),
      block({ flowClass: 'excluded', texts: ['another line of prose continues the preceding sentence,'], pageRects: [[4, 90, 706, 520, 717]] }),
      block({ texts: [LINE_17], pageRects: [[4, 90, 685, 520, 696]] }),
    );
    for (let i = 0; i < 12_500; i++) content.push(block({ texts: ['A complete paragraph.'] }));
    return content;
  }

  it('lets a timer run inside the scan and keeps overlapping loads waiting for both restores', async () => {
    const content = book();
    const last = vi.fn(() => 'Final paragraph.');
    content.at(-1)!.content = [{ get text() { return last(); } }];
    const { reader, internal } = fakeReader({ content });
    class ReaderPromise extends Promise<unknown> {}
    let enabled = true;
    const d = deps({
      enabled: () => enabled, joinEnabled: () => enabled,
      readerPromise: (_reader, executor) => new ReaderPromise(executor),
    });
    const repair = createSkippedLines(d);
    repair.attach(reader);
    enabled = false;
    const results: unknown[] = [];
    const load = () => {
      const promise = internal._loadSDT();
      expect(promise).toBeInstanceOf(ReaderPromise);
      return promise.then(sdt => {
        results.push(sdt);
        expect(content[15].nextPart).toEqual([16]);
        expect(content[17].previousPart).toEqual([16]);
        expect(content[19].nextPart).toEqual([20]);
        expect(content[20]).toMatchObject({ previousPart: [19], nextPart: [21], flowClass: 'body' });
        expect(content[21].previousPart).toEqual([20]);
      });
    };
    const first = load(), second = load();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(results).toHaveLength(0);
    expect(last).not.toHaveBeenCalled();
    expect(content[15].nextPart).toEqual([17]);
    await Promise.all([first, second, load()]);
    const visits = last.mock.calls.length;
    await load();
    expect(last).toHaveBeenCalledTimes(visits);
    expect(results).toHaveLength(4);
    expect(results.every(value => value === internal._sdt)).toBe(true);
    expect(d.errors).toEqual([]);
    expect(d.lines).toHaveLength(4);
    expect(repair.inspect(reader)).toMatchObject({ restored: [{ index: 16 }, { index: 20 }], joined: [{ after: 19, before: 21 }] });
  });

  it('coalesces by structure while returning each original load result', async () => {
    const structure = { content: book() };
    class Reader {
      _sdt?: { structure: typeof structure };
      async _loadSDT() { return this._sdt = { structure }; }
    }
    const internal = new Reader();
    const d = deps();
    const repair = createSkippedLines(d);
    repair.attach({ _internalReader: internal });
    const first = internal._loadSDT(), a = internal._sdt;
    const second = internal._loadSDT(), b = internal._sdt;
    expect(a).not.toBe(b);
    expect(await first).toBe(a);
    expect(structure.content[16].flowClass).toBe('body');
    expect(await second).toBe(b);
    expect(d.lines).toHaveLength(2);
  });

  it('does not read geometry for an unlinked book of complete sentences', async () => {
    const geometry = vi.fn(() => [[0, 1, 2, 3, 4]]);
    const content = Array.from({ length: 12_500 }, () => ({
      ...block({ texts: ['A complete sentence.'] }), get pageRects() { return geometry(); },
    }));
    const { reader, internal } = fakeReader({ content });
    const repair = createSkippedLines(deps({ joinEnabled: () => true }));
    repair.attach(reader);
    let returned = false;
    const loading = internal._loadSDT().then(() => { returned = true; });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(returned).toBe(false);
    await loading;
    expect(geometry).not.toHaveBeenCalled();
  });

  it.each(['dispose', 'detach', 'close', 'reload'])('settles both callers without publishing staged links on %s', async action => {
    const content = book();
    const { reader, internal } = fakeReader({ content });
    let dead = false;
    const d = deps({ joinEnabled: () => true, isDead: value => dead && value === internal });
    const repair = createSkippedLines(d);
    repair.attach(reader);
    // The first body block's type is checked in the join scan, after
    // the first restore is staged. Closing here must discard that restore.
    let scheduled = false;
    Object.defineProperty(content[0], 'type', { get() {
      if (!scheduled) setTimeout(() => {
        if (action === 'dispose') repair.dispose();
        if (action === 'detach') repair.detach(reader);
        if (action === 'close') dead = true;
        if (action === 'reload') internal._sdt = null;
      }, 0);
      scheduled = true;
      return 'paragraph';
    } });
    const loading = [internal._loadSDT(), internal._loadSDT()];
    const sdt = internal._sdt;
    for (const result of await Promise.all(loading)) expect(result).toBe(sdt);
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(scheduled).toBe(true);
    expect(content[16].flowClass).toBe('excluded');
    expect(content[15].nextPart).toEqual([17]);
    expect(content[19].nextPart).toBeUndefined();
    expect(d.errors).toEqual([]);
    expect(d.lines).toHaveLength(1);
  });

  it('shares a failed repair, keeps every original link and retries on another load', async () => {
    const content = book();
    const { reader, internal } = fakeReader({ content });
    const error = new Error('cannot clone a ref');
    let attempts = 0;
    const d = deps({ joinEnabled: () => true, cloneInto: (_reader, ref) => {
      if (++attempts === 6) throw error;
      return ref;
    } });
    const repair = createSkippedLines(d);
    repair.attach(reader);
    const results = await Promise.all([internal._loadSDT(), internal._loadSDT()]);
    expect(results.every(value => value === internal._sdt)).toBe(true);
    expect(d.errors).toEqual([error]);
    expect(content[15].nextPart).toEqual([17]);
    expect(content[16].flowClass).toBe('excluded');
    expect(content[19].nextPart).toBeUndefined();
    await internal._loadSDT();
    expect(content[16].flowClass).toBe('body');
    expect(content[20].flowClass).toBe('body');
  });

  it('rolls back writes when a reader block refuses a link', async () => {
    const content = manuscript();
    const original = structuredClone(content);
    Object.freeze(content[17]);
    const { reader, internal } = fakeReader({ content });
    const d = deps();
    const repair = createSkippedLines(d);
    repair.attach(reader);
    expect(await internal._loadSDT()).toBe(internal._sdt);
    expect(content).toStrictEqual(original);
    expect(d.errors).toHaveLength(1);
    expect(repair.inspect(reader)).toMatchObject({ at: null, restored: [] });
  });

  it('checks elapsed time inside a single paragraph with many text nodes', async () => {
    let now = 0, visited = 0;
    const nodes = Array.from({ length: 512 }, () => ({ get text() {
      if (++visited === 1) now += 12;
      return 'Text. ';
    } }));
    const content = [block({ content: nodes }), block({ texts: ['Another sentence.'] })];
    const { reader, internal } = fakeReader({ content });
    const repair = createSkippedLines(deps({ enabled: () => false, joinEnabled: () => true }));
    repair.attach(reader);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const loading = internal._loadSDT();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(visited).toBeGreaterThan(0);
      expect(visited).toBeLessThan(nodes.length);
      await loading;
      expect(visited).toBe(nodes.length);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps large repair logs cooperative after publishing every link', async () => {
    const content = Array.from({ length: 32 }, (_, i) =>
      block({ texts: ['a continuous passage'], pageRects: [[i, 40, 60, 520, 75]] }));
    const { reader, internal } = fakeReader({ content });
    let now = 0, logged = 0;
    const repair = createSkippedLines(deps({
      joinEnabled: () => true,
      debug(message) {
        if (message.startsWith('paragraph parts') && ++logged === 1) now += 12;
      },
    }));
    repair.attach(reader);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const loading = internal._loadSDT();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(logged).toBe(1);
      expect(content.at(-1)?.previousPart).toEqual([30]);
      await loading;
      expect(logged).toBe(31);
    } finally {
      clock.mockRestore();
    }
  });

  it('does not repair a late resolution after disposal or mask a late rejection', async () => {
    const content = manuscript();
    const good = fakeReader({ content });
    const bad = fakeReader(null, { fail: true });
    const repair = createSkippedLines(deps());
    repair.attach(good.reader);
    repair.attach(bad.reader);
    const load = good.internal._loadSDT();
    const failed = bad.internal._loadSDT();
    repair.dispose();
    await expect(failed).rejects.toThrow('no pack');
    expect(await load).toBe(good.internal._sdt);
    expect(content[16].flowClass).toBe('excluded');
  });
});
