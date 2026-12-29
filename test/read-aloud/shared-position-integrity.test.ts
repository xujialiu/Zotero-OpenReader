import { describe, expect, it } from 'vitest';
import { createTextAnchor, type TextAnchor } from '../../src/core/document-anchor';
import { captureShared, resolveSharedItem, sdtPositionAt, snapshotBlocks } from '../../src/read-aloud/sdt-anchor';

// Exercise the plugin's real SDT snapshot -> resolution -> source-position
// boundary, without involving a WebDAV server or a user's stored positions.
const paths = ['/6/4!/4/2', '/6/4!/4/4', '/6/4!/4/6'];
const locator = (path: string) => `epubcfi(${path})`;
const missingLocator = locator('/6/88!/4/2');
const quotation = (exact: string): TextAnchor => ({ exact, prefix: '', suffix: '' });
const blocksOf = (...paragraphs: string[]) => snapshotBlocks({
  content: paragraphs.map((text, index) => ({ anchor: { selectorMap: paths[index] }, content: [{ text }] })),
});

describe('shared short-heading recovery (#234)', () => {
  it.each([
    ['Chapter 7', 'Chapter 70', 'Chapter 71'],
    ['7', '17', '70'],
    ['第7章', '第7章的故事', '第70章'],
  ])('recovers %j rather than either longer quotation', (heading, before, after) => {
    const blocks = blocksOf(before, heading, after);
    const result = resolveSharedItem(quotation(heading), missingLocator, blocks);
    expect(result).toMatchObject({ outcome: 'resolved', block: blocks[1], start: 0, end: heading.length, moved: 'locator-did-not-resolve' });
  });

  it.each([locator(paths[0]), missingLocator])('refuses an absent whole heading with locator %s', (where) => {
    const result = resolveSharedItem(quotation('Volume One Chapter 7'), where, blocksOf('Volume One Chapter 70'));
    expect(result).toMatchObject({ outcome: 'unresolved', search: 'not-found' });
  });

  it('recovers elsewhere when a valid locator names the longer heading', () => {
    const blocks = blocksOf('Chapter 70', 'Chapter 7');
    expect(resolveSharedItem(quotation('Chapter 7'), locator(paths[0]), blocks)).toMatchObject({
      outcome: 'resolved', block: blocks[1], moved: 'text-disagreed',
    });
  });
});

describe('punctuation inside a token at a quotation edge (#566)', () => {
  it.each([
    ['Chapter 1', 'Chapter 1.1'],
    ['Item 2', 'Item 2,000'],
    ['1', '3.1'],
    ['000', '2,000'],
    ['Don', "Don't"],
    ['Don', 'Don’t'],
    ['re', 'we’re'],
    ['Chapter 1.', 'Chapter 1.1'],
  ])('recovers %j instead of accepting a fragment of %j', (heading, wrong) => {
    const blocks = blocksOf(wrong, heading);
    const where = locator(paths[0]);
    expect(resolveSharedItem(quotation(heading), where, blocks)).toMatchObject({
      outcome: 'resolved', block: blocks[1], start: 0, end: heading.length, moved: 'text-disagreed',
    });
    expect(resolveSharedItem(quotation(heading), where, [blocks[0]])).toMatchObject({
      outcome: 'unresolved', search: 'not-found',
    });
  });

  it('distinguishes a sentence stop from an attested decimal separator', () => {
    const blocks = blocksOf('Chapter 1.1', 'Chapter 1. Next');
    const where = locator(paths[0]);
    const heading = quotation('Chapter 1');
    expect(resolveSharedItem({ ...heading, suffix: '. Next' }, where, blocks)).toMatchObject({
      outcome: 'resolved', block: blocks[1], moved: 'text-disagreed',
    });
    expect(resolveSharedItem({ ...heading, suffix: '.1' }, where, blocks)).toMatchObject({
      outcome: 'resolved', block: blocks[0], moved: null,
    });
  });
});

describe('fullwidth punctuation at a shared quotation edge (#635)', () => {
  it.each([
    ['Chapter 1', 'Chapter 1．1'],
    ['Chapter 1', 'CHAPTER １．１'],
    ['1', '3．1'],
    ['Item 2', 'Item 2，000'],
    ['000', '２，000'],
    ['Don', 'Don＇t'],
    ['章１', '章１．２'],
  ])('recovers the complete %j past %j and refuses its absence', (heading, wrong) => {
    const blocks = blocksOf(wrong, heading);
    const where = locator(paths[0]);
    expect(resolveSharedItem(quotation(heading), where, blocks)).toMatchObject({
      outcome: 'resolved', block: blocks[1], start: 0, end: heading.length, agreement: 'exact', moved: 'text-disagreed',
    });
    expect(resolveSharedItem(quotation(heading), where, [blocks[0]])).toMatchObject({
      outcome: 'unresolved', search: 'not-found',
    });
  });

  it.each([
    ['1.2', '１．２'],
    ['１．２', '1.2'],
    ['2,000', '２，０００'],
    ["Don't", 'Don＇t'],
  ])('matches the entire %j against %j at the original offset', (exact, text) => {
    const lead = '前言。oﬃce🙂 ';
    const blocks = blocksOf(lead + text + '。');
    expect(resolveSharedItem(quotation(exact), locator(paths[0]), blocks)).toMatchObject({
      outcome: 'resolved', start: lead.length, end: lead.length + text.length, agreement: 'aligned',
    });
  });

  it.each([
    ['章１', '章１。２章'],
    ['章１', '章１，下一节'],
    ['章１', '章１． ２章'],
  ])('retains an exact %j before ordinary punctuation in %j', (heading, paragraph) => {
    expect(resolveSharedItem(quotation(heading), locator(paths[0]), blocksOf(paragraph))).toMatchObject({
      outcome: 'resolved', agreement: 'exact', start: 0, end: heading.length,
    });
  });

  it('keeps a context-attested cut next to Han text at its original position', () => {
    const text = '前１．２后。 １。';
    const anchor = createTextAnchor(text, 1, 2);
    expect(resolveSharedItem(anchor, locator(paths[0]), blocksOf(text))).toMatchObject({
      outcome: 'resolved', start: 1, end: 2, agreement: 'exact',
    });
  });
});

describe('a closing quote after the last word (#641)', () => {
  it.each([["'", "'"], ['‘', '’'], ['＇', '＇']])('keeps the quoted hit in %sDon%s tied with a later copy', (open, close) => {
    const blocks = blocksOf(open + 'Don' + close + ' and Don.');
    for (const where of [locator(paths[0]), missingLocator]) {
      expect(resolveSharedItem(quotation('Don'), where, blocks)).toMatchObject({ outcome: 'unresolved', search: 'ambiguous' });
    }
  });

  it('ends an exact heading before the closing quote beside Han text', () => {
    const blocks = blocksOf('‘章１’及‘章２’');
    expect(resolveSharedItem(quotation('章１'), locator(paths[0]), blocks)).toMatchObject({
      outcome: 'resolved', start: 1, end: 3, agreement: 'exact',
    });
  });

  it('chooses the quoted word alone when the other hit is a contraction', () => {
    const blocks = blocksOf('‘Don’ and Don’t.');
    expect(resolveSharedItem(quotation('Don'), locator(paths[0]), blocks)).toMatchObject({
      outcome: 'resolved', start: 1, end: 4, agreement: 'exact',
    });
  });
});

describe('within-block ambiguity reaches the shared-position caller (#234)', () => {
  it.each([locator(paths[0]), missingLocator])('refuses identical uncontextualized copies with locator %s', (where) => {
    expect(resolveSharedItem(quotation('Yes.'), where, blocksOf('Yes. Yes.'))).toMatchObject({ outcome: 'unresolved', search: 'ambiguous' });
  });

  it('does not rescue ambiguity in the named block with a unique occurrence elsewhere', () => {
    expect(resolveSharedItem(quotation('Yes.'), locator(paths[0]), blocksOf('Yes. Yes.', 'Yes.'))).toMatchObject({
      outcome: 'unresolved', search: 'ambiguous', because: 'text-disagreed',
    });
  });

  it.each([false, true])('propagates an ambiguous winner even when it is visited last: %s', (reverse) => {
    const paragraphs = ['Yes!', 'Yes. Yes.'];
    if (reverse) paragraphs.reverse();
    expect(resolveSharedItem(quotation('Yes.'), missingLocator, blocksOf(...paragraphs))).toMatchObject({
      outcome: 'unresolved', search: 'ambiguous',
    });
  });

  it.each([false, true])('allows a stronger unique winner after weaker ambiguity, reversed: %s', (reverse) => {
    const paragraphs = ['Yes! Yes!', 'Yes.'];
    if (reverse) paragraphs.reverse();
    const result = resolveSharedItem(quotation('Yes.'), missingLocator, blocksOf(...paragraphs));
    expect(result).toMatchObject({ outcome: 'resolved', agreement: 'exact', block: { text: 'Yes.' } });
  });

  it.each([false, true])('allows context to select a unique block over tied copies, reversed: %s', (reverse) => {
    const paragraphs = ['Earlier. Yes. Earlier. Yes.', 'Unique lead. Yes. Unique tail.'];
    const anchor = createTextAnchor(paragraphs[1], paragraphs[1].indexOf('Yes.'), paragraphs[1].indexOf('Yes.') + 4);
    if (reverse) paragraphs.reverse();
    expect(resolveSharedItem(anchor, missingLocator, blocksOf(...paragraphs))).toMatchObject({
      outcome: 'resolved', block: { text: 'Unique lead. Yes. Unique tail.' },
    });
  });
});

describe('context clipped inside a word (#560)', () => {
  const lead = 'Then he looked down at the old book. ';
  const tail = ' It was the same picture as before. ';
  const capture = (block: ReturnType<typeof blocksOf>[number], start: number) => captureShared(block, {
    text: 'Yes.', start: [0, 0, start], end: [0, 0, start + 4],
  })!;
  const decimal = '.2 was the limit in this trial. ';
  const price = ' The price was set at a flat 12.';

  it.each([
    lead + 'Yes.' + tail + lead.replace('he ', 'she ') + 'Yes.' + tail,
    lead + 'Yes. Then she went back to the store. ' + lead + 'Yes. Then she went back to the storehouse.',
    ('Then he looked down at the old bók. Yes.' + tail + 'Then she looked down at the old bók. Yes.' + tail).normalize('NFD'),
  ])('refuses identical captures at both occurrences of Yes. in %s', text => {
    const [block] = blocksOf(text);
    const first = capture(block, text.indexOf('Yes.'));
    const second = capture(block, text.lastIndexOf('Yes.'));
    expect(second).toEqual(first);
    for (const where of [second.locator, missingLocator]) {
      expect(resolveSharedItem(second.anchor, where, [block])).toMatchObject({ outcome: 'unresolved', search: 'ambiguous' });
    }
  });

  it.each([
    [decimal, '1' + decimal],
    [decimal.replace('.', ','), '1' + decimal.replace('.', ',')],
    [decimal.replace('.2', "'s"), 'A' + decimal.replace('.2', "'s")],
  ])('refuses identical captures with a prefix clipped at punctuation in %s (#630)', (first, second) => {
    const [block] = blocksOf(first + 'Yes.' + tail + second + 'Yes.' + tail);
    const saved = capture(block, 105);
    expect(saved).toEqual(capture(block, 32));
    for (const where of [saved.locator, missingLocator]) {
      expect(resolveSharedItem(saved.anchor, where, [block])).toMatchObject({ outcome: 'unresolved', search: 'ambiguous' });
    }
  });

  it('refuses a tie when the suffix ends at the decimal point (#630)', () => {
    const text = lead + 'Yes.' + price + ' ' + lead + 'Yes.' + price + '7';
    const [block] = blocksOf(text);
    const saved = capture(block, text.lastIndexOf('Yes.'));
    expect(saved).toEqual(capture(block, text.indexOf('Yes.')));
    expect(resolveSharedItem(saved.anchor, saved.locator, [block])).toMatchObject({ outcome: 'unresolved', search: 'ambiguous' });
  });

  it('retains the visible digit when the two clipped prefixes differ (#630)', () => {
    const text = '1' + decimal.replace('2', '3') + 'Yes.' + tail + '1' + decimal + 'Yes.' + tail;
    const [block] = blocksOf(text);
    const start = text.lastIndexOf('Yes.');
    const saved = capture(block, start);
    expect(resolveSharedItem(saved.anchor, saved.locator, [block])).toMatchObject({ outcome: 'resolved', start, agreement: 'exact' });
  });

  it('keeps the correct adjacent Han quotation with full context (#630)', () => {
    const text = '甲' + '前'.repeat(31) + '你好' + '后'.repeat(32) + '乙' + '前'.repeat(31) + '你好' + '后'.repeat(32);
    const start = text.lastIndexOf('你好');
    const anchor = createTextAnchor(text, start, start + 2);
    expect(resolveSharedItem(anchor, locator(paths[0]), blocksOf(text))).toMatchObject({ outcome: 'resolved', start, agreement: 'exact' });
  });

  it.each([
    'He looked. Yes.' + tail + 'She looked. Yes.' + tail,
    lead + 'Yes.' + tail + lead.replace('he ', 'we ') + 'Yes.' + tail,
  ])('keeps distinguishing whole words and different visible letters in %s', text => {
    const [block] = blocksOf(text);
    const first = capture(block, text.indexOf('Yes.'));
    expect(resolveSharedItem(first.anchor, first.locator, [block])).toMatchObject({ outcome: 'resolved', start: text.indexOf('Yes.') });
  });
});

describe('a late shared occurrence becomes the correct SDT point (#234)', () => {
  it.each([locator(paths[0]), missingLocator])('finds the 100th copy with locator %s and crosses text-node boundaries', (where) => {
    const text = Array.from({ length: 100 }, (_, index) => `Entry ${index}. Yes. Following ${index}.`).join(' ');
    const start = text.lastIndexOf('Yes.');
    const split = start + 2;
    const blocks = snapshotBlocks({ content: [{
      anchor: { selectorMap: paths[0] },
      content: [{ text: text.slice(0, split) }, { text: text.slice(split) }],
    }] });
    const result = resolveSharedItem(createTextAnchor(text, start, start + 4), where, blocks);
    expect(result).toMatchObject({ outcome: 'resolved', start, end: start + 4 });
    if (result.outcome !== 'resolved') throw new Error('The contextual late reply was not resolved');
    expect(sdtPositionAt(result.block, result.start, result.end)).toEqual({ start: [0, 0, start], end: [0, 1, 2] });
  });
});

describe('mixed canonical spellings within one quotation (#351)', () => {
  it('uses context to resume at the mixed occurrence in original SDT coordinates', () => {
    const blocks = snapshotBlocks({ content: [{
      anchor: { selectorMap: paths[0] },
      content: [{ text: 'Café déjà. Café de' }, { text: '\u0301jà.' }],
    }] });
    const block = blocks[0];
    const result = resolveSharedItem(createTextAnchor(block.text, 11, block.text.length), locator(block.path), blocks);
    expect(result).toMatchObject({ outcome: 'resolved', agreement: 'exact', start: 11, end: block.text.length });
    if (result.outcome === 'resolved') {
      expect(sdtPositionAt(block, result.start, result.end)).toEqual({ start: [0, 0, 11], end: [0, 1, 4] });
    }
    expect(resolveSharedItem(quotation('Café déjà.'), locator(block.path), blocks)).toMatchObject({ search: 'ambiguous' });
  });
});

describe('competing approximate quotations (#352)', () => {
  const quote = quotation('She has [1] cats.');
  it.each([locator(paths[0]), missingLocator])('keeps competing placements past a footnote at %s (#489)', where => {
    for (const marker of [1, 2]) {
      const lead = `She has cats. [${marker}] Then one day it rained. `;
      const blocks = blocksOf(lead + 'She has cats.');
      const result = resolveSharedItem({ ...quote, prefix: lead.slice(-32) }, where, blocks);
      expect(result).toMatchObject({ outcome: 'resolved', start: 42, end: 54, agreement: 'aligned' });
      if (result.outcome === 'resolved') {
        expect(sdtPositionAt(result.block, result.start, result.end)?.start).toEqual([0, 0, 42]);
      }
      expect(resolveSharedItem(quote, where, blocks)).toMatchObject({ outcome: 'unresolved', search: 'ambiguous' });
    }
  });
  it('refuses an approximate tie in the locator block', () => {
    const blocks = blocksOf('She has cats. She has cats.');
    expect(resolveSharedItem(quote, locator(paths[0]), blocks)).toMatchObject({ outcome: 'unresolved', search: 'ambiguous' });
  });
  it('lets a later approximate match win by context', () => {
    const prefix = 'She has cats. ';
    const blocks = blocksOf(prefix + 'She has cats.');
    expect(resolveSharedItem({ ...quote, prefix }, locator(paths[0]), blocks)).toMatchObject({
      outcome: 'resolved', start: prefix.length, agreement: 'aligned',
    });
  });
});
