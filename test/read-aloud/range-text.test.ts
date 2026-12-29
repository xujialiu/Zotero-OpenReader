import { describe, expect, it } from 'vitest';
import { IMAGE, rangeParts, rangeSpells } from '../../src/read-aloud/range-text';
import { BR, paragraph, type Child } from './fake-dom';

/** NFC, white space collapsed and trimmed: what highlight-style compares. */
const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

/** A range from the start of the paragraph's first text node to the end of its last. */
function whole(children: Child[]) {
  const p = paragraph(children);
  const last = p.texts[p.texts.length - 1];
  return p.range(p.texts[0], 0, last, last.data.length);
}

const spells = (children: Child[], segment: string) => rangeSpells(rangeParts(whole(children))!, norm(segment), norm);

describe('rangeParts: what a range covers (issue #209)', () => {
  it('is the covered slice of one text node', () => {
    const p = paragraph(['Roses are red.']);
    expect(rangeParts(p.range(p.texts[0], 6, p.texts[0], 9))).toEqual(['are']);
  });

  it('gives a newline for a <br> inside the range and a gap for an <img>', () => {
    expect(rangeParts(whole(['Roses are red,', BR, 'Violets ', { img: { alt: 'x' } }, ' blue.']))).toEqual(['Roses are red,', '\n', 'Violets ', IMAGE, ' blue.']);
  });

  it('leaves out a <br> right after the range ends', () => {
    const p = paragraph(['Roses are red,', BR, 'Violets are blue.']);
    expect(rangeParts(p.range(p.texts[0], 0, p.texts[0], 14))).toEqual(['Roses are red,']);
  });

  it('reads text and a <br> inside an inline element', () => {
    expect(rangeParts(whole(['One ', { span: ['two', BR, 'three'] }, ' four.']))).toEqual(['One ', 'two', '\n', 'three', ' four.']);
  });

  it('answers null for a range it cannot walk', () => {
    expect(rangeParts({ toString: () => 'anything' })).toBeNull();
    expect(rangeParts(null)).toBeNull();
  });
});

describe('rangeSpells: the Segment around the images (issue #209)', () => {
  it('matches an unspaced <br>, which Zotero spells as a space', () => {
    expect(spells(['Roses are red,', BR, 'Violets are blue.'], 'Roses are red, Violets are blue.')).toBe(true);
  });

  it('takes whatever Zotero read for an image, whatever the page says about it', () => {
    // The EPUB view relabels the image; Zotero read "x over y" from the file
    const relabeled: Child[] = ['The ratio ', { img: { alt: 'x over y', 'aria-label': 'Zoom In' } }, ' stays fixed.'];
    expect(spells(relabeled, 'The ratio x over y stays fixed.')).toBe(true);
    expect(spells(['Let ', { img: { 'aria-label': 'Zoom In', alt: 'xi.png' } }, ' be given.'], 'Let x sub i be given.')).toBe(true);
  });

  it('matches an image Zotero gave no text', () => {
    expect(spells(['A small figure ', { img: { alt: 'figure-1.png' } }, ' sits here.'], 'A small figure sits here.')).toBe(true);
  });

  it('matches two images, and text after the last', () => {
    expect(spells(['If ', { img: {} }, ' and ', { img: {} }, ' hold, stop.'], 'If a > b and b > c hold, stop.')).toBe(true);
  });

  it('refuses text that differs outside the gaps (the wrong node, issue #4)', () => {
    expect(spells(['The ratio ', { img: {} }, ' stays fixed.'], 'The ratio x over y moves.')).toBe(false);
    expect(spells(['Roses are red,'], 'Violets are blue.')).toBe(false);
    expect(spells(['If ', { img: {} }, ' and ', { img: {} }, ' hold.'], 'If a and b and c fail.')).toBe(false);
  });

  it('refuses a range that is only an image, which would match anything', () => {
    const p = paragraph(['a', { img: { alt: 'x' } }, 'b']);
    const onlyImage = rangeParts(p.range(p.texts[0], 1, p.texts[1], 0))!;
    expect(onlyImage).toEqual(['', IMAGE, '']);
    expect(rangeSpells(onlyImage, 'Any sentence at all.', norm)).toBe(false);
  });
});

describe('linked reference groups in the comparison range (#493)', () => {
  function wrapped(extra: Child[] = [], href = '#n', label = '1', multiple = false) {
    const marker = { span: [label] };
    const group: Child[] = [{ span: [marker, ...extra] }];
    if (multiple) group.push(', ', { span: [{ span: [{ span: ['2'] }] }] });
    const p = paragraph(['The claim[', ...group, '] still holds.']);
    for (const text of p.texts) {
      if (text.data !== label && text.data !== '2') continue;
      Object.assign(text.parentNode, {
        localName: 'a', textContent: text.data,
        getAttribute: (name: string) => name === 'href' ? href : null,
      });
    }
    if (multiple) p.texts.at(-2)!.parentNode.parentNode!.localName = 'em';
    const last = p.texts.at(-1)!;
    return { ...p, all: p.range(p.texts[0], 0, last, last.data.length) };
  }

  it.each([false, true])('looks through pure inline wrappers for a complete linked group (multiple=%s)', multiple => {
    const { all } = wrapped([], '#n', '1', multiple);
    const shown = all.toString();
    for (const mode of ['native', true] as const) {
      const parts = rangeParts(all, mode)!;
      expect(rangeSpells(parts, 'The claim still holds.', norm)).toBe(true);
      expect(rangeSpells(parts, 'The claim never holds.', norm)).toBe(false);
    }
    expect(rangeParts(all)!.join('')).toBe(shown);
  });

  it('requires both brackets and refuses wrappers with unrelated content or links', () => {
    const { texts, range } = wrapped();
    for (const partial of [range(texts[0], 10, texts[2], 14), range(texts[0], 0, texts[2], 0)]) {
      expect(rangeParts(partial, 'native')!.join('')).toBe(partial.toString());
    }
    for (const { all } of [wrapped([' text']), wrapped([{ img: {} }]), wrapped([BR]),
      wrapped([], 'https://example.org/#n'), wrapped([], '#n', 'mild')]) {
      expect(rangeParts(all, 'native')).toEqual(rangeParts(all));
    }
  });

  function group(left = 'A[', between = ', ', right = ']B', label = '2', href = '#b') {
    const p = paragraph([left, { span: ['1'] }, between, { span: [label] }, right]);
    const nodes = p.root.childNodes;
    for (const i of [1, 3]) {
      Object.assign(nodes[i], {
        localName: 'a', textContent: p.texts[i].data,
        previousSibling: nodes[i - 1], nextSibling: nodes[i + 1],
        getAttribute: (name: string) => name === 'href' ? (i === 1 ? '#a' : href) : null,
      });
    }
    return { ...p, all: p.range(p.texts[0], 0, p.texts[4], right.length) };
  }

  it.each([['A[', ', ', ']B'], ['A(', '; ', ')B'], ['A[', '–', ']B'], ['A[', '][', ']B']])(
    'omits just the complete group in %s1%s2%s', (left, between, right) => {
      const { all } = group(left, between, right);
      expect(rangeParts(all)!.join('')).toBe(all.toString());
      expect(rangeParts(all, true)!.join('')).toBe('AB');
    },
  );

  it('requires both delimiters and both links to be covered', () => {
    const { texts, range } = group();
    for (const partial of [
      range(texts[0], 2, texts[4], 2), range(texts[0], 0, texts[4], 0),
      range(texts[0], 0, texts[3], 1), range(texts[1], 0, texts[4], 2),
    ]) expect(rangeParts(partial, true)!.join('')).toBe(partial.toString());
    const single = group('A[', '][', ']B');
    expect(rangeParts(single.range(single.texts[0], 0, single.texts[2], 0), true)!.join('')).toBe('A[1');
  });

  it.each([
    ['A[', ', ', ')B'], ['A[', ' and ', ']B'], ['A[', ', 3, ', ']B'],
    ['A[', ', ', ']B', 'mild'], ['A[', ', ', ']B', 'see text'],
    ['A[', ', ', ']B', '2'.repeat(41)], ['A[', ', ', ']B', '2', 'chapter.xhtml'],
    ['A[', ', ', ']B', '2', 'https://example.org/#a'],
  ])('leaves an unverified group intact (%s1%s%s)', (...args) => {
    const { all } = group(...args);
    expect(rangeParts(all, true)!.join('')).toBe(all.toString());
  });
});
