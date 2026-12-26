import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The pane's stylesheet against the platforms (issue #56).
 *
 * Zotero's own preferences.css gives every XUL button `margin: 0 -2px -1px`
 * on macOS only, where the toolkit's Aqua margins would otherwise stand,
 * and leaves the toolkit's 5px inline margins alone on Windows and Linux.
 * The sheet's button rules put the macOS pairs apart again and must apply
 * nowhere else: elsewhere the same margin would land on top of the
 * toolkit's, and nothing in this repository can measure a Windows pane.
 * macOS is told by the `ztts-mac` class ui/platform-class.ts puts on the
 * pane's root, never by a media query: `-moz-platform` is honored in
 * chrome and UA sheets only, and this sheet reaches the window under the
 * xpi's jar:file: URL, where such a block never matches (measured
 * 2026-09-06).
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sheet = readFileSync(join(root, 'addon', 'content', 'preferences.css'), 'utf8');

interface Rule {
  /** The at-rule preludes enclosing the rule, outermost first. */
  conditions: string[];
  selector: string;
  declarations: string;
}

/** Every style rule of the sheet, comments stripped, nesting tracked. */
function rulesOf(css: string): Rule[] {
  const out: Rule[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (ch === '{') {
      stack.push(buf.trim());
      buf = '';
    } else if (ch === '}') {
      const prelude = stack.pop() ?? '';
      const declarations = buf.trim();
      if (declarations) out.push({ conditions: stack.filter((p) => p.startsWith('@')), selector: prelude, declarations });
      buf = '';
    } else {
      buf += ch;
    }
  }
  return out;
}

describe('the pane stylesheet and the platforms (issue #56)', () => {
  const buttonRules = rulesOf(sheet).filter((r) => /\bbutton\b/.test(r.selector));

  it('spaces a button after a button, and a ? after a button, on macOS', () => {
    const pair = buttonRules.find((r) => /button\s*\+\s*button/.test(r.selector));
    expect(pair?.declarations).toMatch(/margin-inline-start:\s*8px/);
    const help = buttonRules.find((r) => /button[^+]*\+\s*label\.ztts-help/.test(r.selector));
    expect(help?.declarations).toMatch(/margin-inline-start:\s*5px/);
  });

  // The spacing rules are the adjacency ones — what a button leaves for
  // what follows it — and those are the ones that would land on top of the
  // toolkit's own margins anywhere but macOS
  it('scopes every adjacency rule by the macOS class on the pane root', () => {
    const spacing = buttonRules.filter((r) => /\+/.test(r.selector));
    expect(spacing.length).toBeGreaterThan(0);
    for (const rule of spacing) {
      expect(rule.selector, rule.selector).toMatch(/^\.ztts-pane\.ztts-mac\b/);
    }
  });

  // The eye inside a secret field is drawn the same on every platform, and
  // the 5px a macOS row leaves after a XUL button is not for it: that rule
  // would move the ? off the column on macOS alone
  it('leaves the eye out of the macOS gap after a button', () => {
    const help = buttonRules.find((r) => /button[^+]*\+\s*label\.ztts-help/.test(r.selector));
    expect(help?.selector).toMatch(/button:not\(\.ztts-reveal\)/);
  });

  it('puts no button rule under an at-rule', () => {
    for (const rule of buttonRules) expect(rule.conditions, rule.selector).toEqual([]);
  });

  it('uses no -moz- media feature anywhere: inert in a plugin sheet', () => {
    expect(sheet.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/@media[^{]*-moz-/);
  });
});

/**
 * The ? icons (issue #53). The glyph reads at the pane's own size, like
 * every other string in the pane: the rule declares no font-size, so the
 * label inherits it. The circle is sized in that same em, and is left a
 * little wider than the glyph's line box, which is 1em tall at
 * `line-height: 1` and has the 1px border on each side to clear.
 */
describe('the ? icons (issue #53)', () => {
  const help = rulesOf(sheet).find((r) => r.selector === 'label.ztts-help[value]');

  it('sets no font-size of its own: the glyph is the pane’s size', () => {
    expect(help).toBeDefined();
    expect(help?.declarations).not.toMatch(/font-size/);
  });

  it('draws the circle wider than the glyph’s 1em line box plus the border', () => {
    const size = (side: string) => Number(help?.declarations.match(new RegExp(`${side}:\\s*([\\d.]+)em`))?.[1]);
    expect(size('width')).toBeGreaterThan(1.15);
    expect(size('height')).toBe(size('width'));
    expect(help?.declarations).toMatch(/line-height:\s*1\b/);
  });

  // Every XUL element is a flex box in Zotero 10's toolkit, so the ? is a
  // flex item that shrinks to its glyph beside a note that wraps, while its
  // height stays: an oval (issue #158)
  it('never gives up its width to the text before it', () => {
    expect(help?.declarations).toMatch(/flex-shrink:\s*0\b/);
  });
});

/**
 * The Zotero section's two links follow a line of text — the credits, and
 * the not-signed-in reason — inside the same description, so they share its
 * baseline; the text ends at its last glyph: measured live on 1.16.2-beta5,
 * the Log in link started 0 px after the reason (issue #159).
 */
describe('the Zotero section’s links (issue #159)', () => {
  it('stand apart from the text before them', () => {
    const rule = rulesOf(sheet).find((r) => /#ztts-zotero-section/.test(r.selector) && /description\s*>\s*span\s*\+\s*label\[is="zotero-text-link"\]/.test(r.selector));
    expect(rule?.declarations).toMatch(/margin-inline-start:\s*6px/);
  });
});

/**
 * As two siblings in a centered hbox the link sat 1.5 px below the text
 * (1.16.2-beta6): each link is the next sibling of the span its text is
 * written to, inside one description (issue #159).
 */
describe('the Zotero section’s markup (issue #159)', () => {
  const markup = readFileSync(join(root, 'addon', 'content', 'preferences.xhtml'), 'utf8');

  it.each(['standard', 'premium'])('puts %s’s links on the line of their text', (tier) => {
    expect(markup).toContain(
      `<description id="ztts-zotero-credits-row-${tier}" hidden="true"><html:span id="ztts-zotero-credits-${tier}"/><label is="zotero-text-link" id="ztts-zotero-buy-${tier}"`,
    );
    expect(markup).toContain(`<description><html:span id="ztts-test-result-zotero-${tier}"/><label is="zotero-text-link" id="ztts-zotero-log-in-${tier}"`);
  });
});

describe('Model menus align with the neighboring text fields (#412)', () => {
  const rules = rulesOf(sheet);
  const fields = rules.find(rule => rule.selector.includes('input[type="text"]') && rule.selector.includes('menulist'));

  it('shares the width and height, keeping the field and caption out of flex shrink', () => {
    expect(fields?.declarations).toMatch(/height:\s*2em/);
    expect(fields?.declarations).toMatch(/width:\s*20em/);
    expect(fields?.declarations).toMatch(/flex-shrink:\s*0/);
    expect(rules.find(r => r.selector === '.ztts-pane .ztts-field-label')?.declarations).toMatch(/flex-shrink:\s*0/);
  });

  it('lets Model feedback wrap and matches the macOS native painted inset', () => {
    expect(rules.find(r => r.selector === '.ztts-pane .ztts-model-row')?.declarations).toMatch(/flex-wrap:\s*wrap/);
    expect(rules.find(r => r.selector === '.ztts-pane .ztts-model-status')?.declarations).toMatch(/min-width:\s*0/);
    expect(rules.find(r => r.selector === '.ztts-pane.ztts-mac menulist')?.declarations).toMatch(/background-clip:\s*padding-box/);
  });
});
