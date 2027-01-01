import { describe, expect, it } from 'vitest';
import { unzipSync, zipSync } from 'fflate';
import { prepareEpubDescriptions } from '../../src/core/epub-descriptions';

const encoder = new TextEncoder();
const chapter = (body: string) => encoder.encode('<html xmlns="http://www.w3.org/1999/xhtml"><head/><body>' + body + '</body></html>');
const name = 'OEBPS/chapter.html';

describe('EPUB description paragraphs (#694)', () => {
  it('exposes nested paragraphs to Zotero without changing term order, index anchors or the original bytes', () => {
    const xml = '<dl><dt>Air</dt><dd id="one" lang="en"><p>A<a data-type="indexterm"/> gas.</p><p>More.</p></dd>'
      + '<dt>Water</dt><dd><p>A liquid.</p></dd></dl>';
    const archive = zipSync({ [name]: chapter(xml), 'OEBPS/other.xhtml': chapter('<p>Other.</p>') });
    const before = archive.slice();
    const copy = prepareEpubDescriptions(archive);
    expect(copy).not.toBeNull();
    const entries = unzipSync(copy!);
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(entries[name]), 'application/xhtml+xml');
    const dl = doc.getElementsByTagName('dl')[0];
    const children = Array.from(dl.childNodes) as Element[];
    expect(children.map(child => [child.localName, child.textContent])).toEqual([
      ['dt', 'Air'], ['div', 'A gas.More.'], ['dt', 'Water'], ['div', 'A liquid.'],
    ]);
    expect(children[1].getAttribute('lang')).toBe('en');
    expect(children[1].getAttribute('id')).toBe('one');
    expect(children[1].getElementsByTagName('a')[0].getAttribute('data-type')).toBe('indexterm');
    expect(entries['OEBPS/other.xhtml']).toEqual(chapter('<p>Other.</p>'));
    expect(archive).toEqual(before);
  });

  it('keeps inline descriptions and unrelated markup on the native path', () => {
    const xml = '<dl><dt>Term</dt><dd>Plain <em>words</em>.</dd></dl>'
      + '<!-- <dl><dd><p>Invisible.</p></dd></dl> --><dd><p>Unrelated.</p></dd>';
    expect(prepareEpubDescriptions(zipSync({ [name]: chapter(xml) }))).toBeNull();
  });

  it('retains the package and chapter names without expanding media for analysis', () => {
    const files = {
      'META-INF/container.xml': encoder.encode('<container/>'),
      'OEBPS/content.opf': encoder.encode('<package/>'),
      'OEBPS/toc.ncx': encoder.encode('<ncx/>'),
      'OEBPS/图像.png': new Uint8Array(2048),
      'OEBPS/定义.xhtml': chapter('<dl><dt>One</dt><dd><p>Intro.</p></dd><dd>Still here.</dd></dl>'),
    };
    const entries = unzipSync(prepareEpubDescriptions(zipSync(files))!);
    expect(Object.keys(entries)).toEqual(Object.keys(files).filter(f => !f.endsWith('.png')));
    expect(new TextDecoder().decode(entries['OEBPS/定义.xhtml'])).toContain('<div><p>Intro.</p></div><dd>Still here.</dd>');
  });
});

it('ignores foreign vocabularies and preserves a group around multiple definitions', () => {
  const xml = '<dl xmlns="urn:other"><dd><p>Leave alone.</p></dd></dl>';
  expect(prepareEpubDescriptions(zipSync({ [name]: chapter(xml) }))).toBeNull();
  const group = '<dl><div><dt>Word</dt><dd><p>One.</p></dd><dd><p>Two.</p></dd></div></dl>';
  const output = prepareEpubDescriptions(zipSync({ [name]: chapter(group) }));
  expect(new TextDecoder().decode(unzipSync(output!)[name])).toContain(
    '<dl><div><dt>Word</dt><div><p>One.</p></div><div><p>Two.</p></div></div></dl>');
});

it('declines an oversized chapter before expanding it', () => {
  const large = new Uint8Array(4 * 1024 * 1024 + 1);
  expect(prepareEpubDescriptions(zipSync({ [name]: large,
    'small.xhtml': chapter('<dl><dt>Term</dt><dd><p>Body.</p></dd></dl>') }))).toBeNull();
});
