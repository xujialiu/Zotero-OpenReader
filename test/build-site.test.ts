import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSite, SITE } from '../scripts/build-site.mjs';

// The public docs site, published to GitHub Pages (issue #57): README.md is
// the index, README.zh.md its Chinese twin, docs/PHILOSOPHY.md and its
// translation keep the addresses they had at the root (issue #109), the
// tutorials keep their paths. The pages are rendered by the same pandoc call as
// `npm run docs`; what differs is everything a search engine reads — the
// title, the description, the canonical URL, the language alternates, the
// sitemap — and the links, which must all resolve on the site.

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const rel = prefix ? posix.join(prefix, name) : name;
    if (statSync(join(dir, name)).isDirectory()) out.push(...walk(join(dir, name), rel));
    else out.push(rel);
  }
  return out;
}

let workspace: string;
let out: string;
const read = (page: string) => readFileSync(join(out, page), 'utf8');
const head = (page: string) => read(page).split('</head>')[0];

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), 'zotero-tts-site-'));
  out = join(workspace, 'output');
  buildSite({
    outDir: out,
    stateDir: join(workspace, 'records'),
    verification: 'test-token',
    modifiedAt: (src: string) => src === 'README.md' ? '2026-09-06T10:20:30+08:00' : '',
  });
  // A build is a dozen pandoc and git runs; ~6 s here under load (2026-09-06).
}, 60_000);

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

describe('build-site', () => {
  it('renders the README as the index, its translation, PHILOSOPHY in both languages and every tutorial, and nothing else', () => {
    const tutorials = readdirSync(join(root, 'tutorials'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `tutorials/${name.slice(0, -3)}.html`);
    const pages = walk(out).filter((file) => file.endsWith('.html'));
    expect(pages.sort()).toEqual(
      ['index.html', 'index.zh.html', 'PHILOSOPHY.html', 'PHILOSOPHY.zh.html', ...tutorials].sort(),
    );
  });

  it('publishes PHILOSOPHY from docs/ at its old address, paired with its translation', () => {
    const h = head('PHILOSOPHY.html');
    expect(h).toContain(`<link rel="canonical" href="${SITE.base}PHILOSOPHY.html">`);
    expect(h).toContain(`<link rel="alternate" hreflang="zh-CN" href="${SITE.base}PHILOSOPHY.zh.html">`);
    expect(read('PHILOSOPHY.html')).toContain('href="PHILOSOPHY.zh.html"');
    expect(read('PHILOSOPHY.zh.html')).toContain('href="PHILOSOPHY.html"');
    expect(read('PHILOSOPHY.html')).toContain(`href="${SITE.repo}/blob/main/notes/NOTES.md"`);
    expect(read('index.zh.html')).toContain('href="PHILOSOPHY.zh.html"');
  });

  it('puts what a search engine reads into the head of the index', () => {
    const h = head('index.html');
    expect(read('index.html')).toMatch(/^<!doctype html>\n<html lang="en">/);
    expect(h).toContain('<title>Zotero-OpenReader</title>');
    expect(h).toMatch(/<meta name="description" content="Text-to-speech for Zotero 10 and 11/);
    expect(h).toContain(`<link rel="canonical" href="${SITE.base}">`);
    expect(h).toContain(`<link rel="alternate" hreflang="en" href="${SITE.base}">`);
    expect(h).toContain(`<link rel="alternate" hreflang="zh-CN" href="${SITE.base}index.zh.html">`);
    expect(h).toContain(`<link rel="alternate" hreflang="x-default" href="${SITE.base}">`);
    expect(h).toContain('<meta name="google-site-verification" content="test-token">');
  });

  it('gives the Chinese index its own language, canonical and description', () => {
    const h = head('index.zh.html');
    expect(read('index.zh.html')).toMatch(/^<!doctype html>\n<html lang="zh-CN">/);
    expect(h).toContain('<title>Zotero-OpenReader</title>');
    expect(h).toMatch(/<meta name="description" content="Zotero 10 和 11 的文字转语音插件/);
    expect(h).toContain(`<link rel="canonical" href="${SITE.base}index.zh.html">`);
    expect(h).toContain(`<link rel="alternate" hreflang="en" href="${SITE.base}">`);
    expect(h).toContain(`<link rel="alternate" hreflang="zh-CN" href="${SITE.base}index.zh.html">`);
  });

  it('titles a tutorial by its heading, with the plugin named, and describes it by its first paragraph', () => {
    const h = head('tutorials/kokoro-fastapi.html');
    expect(h).toContain('<title>Kokoro-FastAPI in Docker · Zotero-OpenReader</title>');
    const description = h.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '';
    expect(description).toMatch(/^Kokoro-FastAPI is the plugin.s local engine/);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(h).toContain(`<link rel="canonical" href="${SITE.base}tutorials/kokoro-fastapi.html">`);
    expect(h).toContain(`<link rel="alternate" hreflang="zh-CN" href="${SITE.base}tutorials/kokoro-fastapi.zh.html">`);
  });

  it('rewrites the links between pages so the site navigates', () => {
    const index = read('index.html');
    expect(index).toContain('href="index.zh.html"');
    expect(index).toContain('href="PHILOSOPHY.html"');
    expect(index).toContain('href="tutorials/kokoro-fastapi.html"');
    expect(read('index.zh.html')).toContain('href="./"');
    expect(read('tutorials/kokoro-fastapi.zh.html')).toContain('href="kokoro-fastapi.html"');
  });

  // The browser tab and the bookmark show the plugin's icon (issue #60);
  // a link from a tutorial page climbs out of tutorials/ first
  it('gives every page the plugin icon as its favicon, copied in once', () => {
    expect(head('index.html')).toContain('<link rel="icon" type="image/png" href="assets/icon.png">');
    expect(head('index.zh.html')).toContain('<link rel="icon" type="image/png" href="assets/icon.png">');
    expect(head('tutorials/kokoro-fastapi.html')).toContain('<link rel="icon" type="image/png" href="../assets/icon.png">');
    expect(existsSync(join(out, 'assets', 'icon.png'))).toBe(true);
  });

  it('copies the images in and points the pages at the copies', () => {
    expect(read('index.html')).toContain('src="assets/word-highlight.gif"');
    expect(existsSync(join(out, 'assets', 'word-highlight.gif'))).toBe(true);
    expect(existsSync(join(out, 'assets', 'player.png'))).toBe(true);
  });

  it('sends every other local file to GitHub', () => {
    const index = read('index.html');
    expect(index).toContain(`href="${SITE.repo}/blob/main/LICENSE"`);
    expect(index).toContain(`href="${SITE.repo}/blob/main/notes/NOTES.md"`);
    expect(walk(out)).not.toContain('LICENSE');
  });

  it('links every page to the repo', () => {
    for (const page of walk(out).filter((file) => file.endsWith('.html'))) {
      expect(read(page), page).toContain(`href="${SITE.repo}"`);
    }
  });

  it('leaves no local link or image dangling', () => {
    for (const page of walk(out).filter((file) => file.endsWith('.html'))) {
      for (const [, url] of read(page).matchAll(/\b(?:src|href)="([^"]+)"/g)) {
        if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(url)) continue;
        const target = posix.join(posix.dirname(page), decodeURIComponent(url.split(/[?#]/)[0]));
        const file = join(out, target);
        const ok = existsSync(file) && (!statSync(file).isDirectory() || existsSync(join(file, 'index.html')));
        expect(ok, `${page} → ${url}`).toBe(true);
      }
    }
  });

  it('writes a sitemap with the language alternates, and a robots.txt that names it', () => {
    const sitemap = read('sitemap.xml');
    expect(sitemap).toContain(`<loc>${SITE.base}</loc>`);
    expect(sitemap).toContain(`<loc>${SITE.base}tutorials/kokoro-fastapi.html</loc>`);
    expect(sitemap).not.toContain('index.html</loc>');
    expect(sitemap).toContain(`<xhtml:link rel="alternate" hreflang="zh-CN" href="${SITE.base}index.zh.html"/>`);
    expect(sitemap).toContain(`<loc>${SITE.base}</loc>\n<lastmod>2026-09-06T10:20:30+08:00</lastmod>`);
    expect(sitemap.match(/<lastmod>/g)).toHaveLength(1);
    expect(read('robots.txt')).toContain(`Sitemap: ${SITE.base}sitemap.xml`);
  });

  it('omits verification when disabled and uses the available Git history', () => {
    const plain = mkdtempSync(join(tmpdir(), 'zotero-tts-site-'));
    try {
      buildSite({ outDir: plain, stateDir: join(workspace, 'records'), verification: '' });
      const history = spawnSync('git', ['log', '-1', '--format=%cI', '--', 'README.md'], { cwd: root, encoding: 'utf8' });
      const date = history.status === 0 ? history.stdout.trim() : '';
      const firstPage = readFileSync(join(plain, 'sitemap.xml'), 'utf8').split('</url>')[0];
      if (date) expect(firstPage).toContain(`<lastmod>${date}</lastmod>`);
      else expect(firstPage).not.toContain('<lastmod>');
      expect(readFileSync(join(plain, 'index.html'), 'utf8')).not.toContain('google-site-verification');
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  }, 60_000);
});

function withSiteFixture(check: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'openreader-site-'));
  try {
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    cpSync(join(root, 'assets/icon.png'), join(dir, 'assets/icon.png'));
    mkdirSync(join(dir, 'docs'));
    mkdirSync(join(dir, 'tutorials'));
    for (const file of ['README', 'docs/PHILOSOPHY', 'tutorials/setup']) {
      writeFileSync(join(dir, file + '.md'), '# Setup\n\nRead this first.\n');
      writeFileSync(join(dir, file + '.zh.md'), '# Paired page\n');
    }
    pinFixture(dir);
    check(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runSite(dir: string, ...args: string[]) {
  return spawnSync(process.execPath, ['scripts/build-site.mjs', ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, GOOGLE_SITE_VERIFICATION: '' },
  });
}

it.each(['stale', 'missing', 'orphan'])('rejects invalid translations before writing any site file (%s)', scenario => {
  withSiteFixture(dir => {
    const source = join(dir, 'tutorials/setup.md');
    if (scenario === 'stale') writeFileSync(source, 'Changed step\n');
    if (scenario === 'missing') rmSync(join(dir, 'tutorials/setup.zh.md'));
    if (scenario === 'orphan') rmSync(source);
    const result = runSite(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/tutorials[\\/]setup\.zh\.md/);
    expect(existsSync(join(dir, 'site'))).toBe(false);
  });
}, 30_000);

it('publishes the same translation after a CRLF checkout', () => {
  withSiteFixture(dir => {
    for (const name of ['README.md', 'README.zh.md']) {
      const file = join(dir, name);
      writeFileSync(file, readFileSync(file, 'utf8').replaceAll('\n', '\r\n'));
    }
    const result = runSite(dir);
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(dir, 'site/index.zh.html'), 'utf8')).toContain('Paired page');
  });
}, 30_000);

function pinFixture(dir: string) {
  const pin = spawnSync(process.execPath, ['scripts/pin-docs.mjs'], { cwd: dir, encoding: 'utf8' });
  expect(pin.status, pin.stderr).toBe(0);
}

function removeTutorial(dir: string) {
  rmSync(join(dir, 'tutorials/setup.md'));
  rmSync(join(dir, 'tutorials/setup.zh.md'));
}

it.each(['site', 'custom output'])('prunes only obsolete generated files in %s after a successful rebuild', name => {
  withSiteFixture(dir => {
    const dest = join(dir, name);
    const build = () => runSite(dir, ...(name === 'site' ? [] : [name]));
    writeFileSync(join(dir, 'tutorials/setup.md'), '![Old](../assets/old.png)\n');
    cpSync(join(dir, 'assets/icon.png'), join(dir, 'assets/old.png'));
    pinFixture(dir);
    expect(build().status).toBe(0);
    const old = ['tutorials/setup.html', 'tutorials/setup.zh.html', 'assets/old.png'];
    for (const file of old) expect(existsSync(join(dest, file))).toBe(true);
    writeFileSync(join(dest, 'tutorials/my notes.html'), 'local');
    removeTutorial(dir);
    rmSync(join(dir, 'assets/old.png'));

    // An intervening failed build must not discard the last successful inventory.
    writeFileSync(join(dir, 'README.md'), '![Missing](assets/missing.png)\n');
    pinFixture(dir);
    expect(build().status).toBe(1);
    for (const file of old) expect(existsSync(join(dest, file))).toBe(true);
    writeFileSync(join(dir, 'README.md'), 'Updated\n');
    pinFixture(dir);
    const result = build();
    expect(result.status, result.stderr).toBe(0);
    expect(runSite(dir, 'fresh').status).toBe(0);
    const fresh = join(dir, 'fresh');
    expect(walk(dest).sort()).toEqual([...walk(fresh), 'tutorials/my notes.html'].sort());
    expect(readFileSync(join(dest, 'tutorials/my notes.html'), 'utf8')).toBe('local');
    for (const file of walk(fresh)) {
      expect(readFileSync(join(dest, file)).equals(readFileSync(join(fresh, file))), file).toBe(true);
    }
  });
}, 30_000);

it('retains edited retired files and never prunes through a linked directory', () => {
  withSiteFixture(dir => {
    expect(runSite(dir).status).toBe(0);
    expect(runSite(dir, 'other').status).toBe(0);
    const edited = join(dir, 'site/tutorials/setup.zh.html');
    writeFileSync(edited, 'manual revision');
    const outside = join(dir, 'saved');
    const folder = join(dir, 'other/tutorials');
    renameSync(folder, outside);
    symlinkSync(outside, folder, 'junction');
    removeTutorial(dir);
    expect(runSite(dir).status).toBe(0);
    expect(runSite(dir, 'other').status).toBe(0);
    expect(readFileSync(edited, 'utf8')).toBe('manual revision');
    expect(existsSync(join(dir, 'site/tutorials/setup.html'))).toBe(false);
    expect(existsSync(join(outside, 'setup.html'))).toBe(true);
    expect(existsSync(join(outside, 'setup.zh.html'))).toBe(true);
  });
}, 30_000);

it('does not use a linked output root to prune another build', () => {
  withSiteFixture(dir => {
    expect(runSite(dir, 'saved').status).toBe(0);
    symlinkSync(join(dir, 'saved'), join(dir, 'site'), 'junction');
    removeTutorial(dir);
    const result = runSite(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('linked output');
    expect(existsSync(join(dir, 'saved/tutorials/setup.html'))).toBe(true);
  });
}, 30_000);

it('preserves hard-linked backups of pages and images during a rebuild', () => {
  withSiteFixture(dir => {
    mkdirSync(join(dir, 'custom/assets'), { recursive: true });
    for (const file of ['index.html', 'assets/icon.png']) {
      const backup = join(dir, file + '.backup');
      writeFileSync(backup, 'saved');
      linkSync(backup, join(dir, 'custom', file));
    }
    const result = runSite(dir, 'custom');
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(dir, 'custom/index.html'), 'utf8')).toContain('<!doctype html>');
    expect(readFileSync(join(dir, 'custom/assets/icon.png'))).toEqual(readFileSync(join(dir, 'assets/icon.png')));
    for (const file of ['index.html', 'assets/icon.png']) {
      expect(readFileSync(join(dir, file + '.backup'), 'utf8')).toBe('saved');
    }
  });
}, 30_000);

it('leaves no withdrawn pages after a failed build and a successful retry', () => {
  withSiteFixture(dir => {
    expect(runSite(dir).status).toBe(0);
    const dest = join(dir, 'site');
    writeFileSync(join(dest, 'manual.txt'), 'keep');
    writeFileSync(join(dir, 'tutorials/setup.md'), 'Updated\n');
    writeFileSync(join(dir, 'tutorials/new.md'), '![Missing](../assets/missing.png)\n');
    writeFileSync(join(dir, 'tutorials/new.zh.md'), 'New translation\n');
    pinFixture(dir);
    const failed = runSite(dir);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('missing.png');
    removeTutorial(dir);
    for (const name of ['new.md', 'new.zh.md']) rmSync(join(dir, 'tutorials', name));
    expect(runSite(dir).status).toBe(0);
    expect(runSite(dir, 'fresh').status).toBe(0);
    expect(walk(dest).sort()).toEqual([...walk(join(dir, 'fresh')), 'manual.txt'].sort());
    expect(readFileSync(join(dest, 'manual.txt'), 'utf8')).toBe('keep');
  });
}, 30_000);

it.each(['throw', 'exit'])('recovers publication after %s during a rename', mode => {
  withSiteFixture(dir => {
    expect(runSite(dir).status).toBe(0);
    writeFileSync(join(dir, 'tutorials/setup.md'), 'Updated\n');
    pinFixture(dir);
    writeFileSync(join(dir, 'interrupt.mjs'), `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (to.endsWith('setup.zh.html')) {
          if ('${mode}' === 'exit') process.exit(41);
          throw Error('Interrupted publication');
        }
        rename(from, to);
      };
      syncBuiltinESMExports();
    `);
    const manual = '.12345678-1234-1234-1234-123456789abc';
    writeFileSync(join(dir, 'site', manual), 'manual');
    const result = spawnSync(process.execPath, ['--import', './interrupt.mjs', 'scripts/build-site.mjs'], {
      cwd: dir, encoding: 'utf8',
    });
    expect(result.status).toBe(mode === 'exit' ? 41 : 1);
    if (mode === 'throw') expect(result.stderr).toContain('Interrupted publication');
    expect(readFileSync(join(dir, 'site/tutorials/setup.html'), 'utf8')).toContain('Updated');
    removeTutorial(dir);
    expect(runSite(dir).status).toBe(0);
    expect(runSite(dir, 'fresh').status).toBe(0);
    expect(walk(join(dir, 'site')).sort()).toEqual([...walk(join(dir, 'fresh')), manual].sort());
    expect(readFileSync(join(dir, 'site', manual), 'utf8')).toBe('manual');
  });
}, 30_000);

it('resolves encoded local URLs and preserves query strings and fragments', () => {
  withSiteFixture(dir => {
    writeFileSync(join(dir, 'assets/icon x.png'), 'copied');
    writeFileSync(join(dir, 'tutorials/my guide.md'), '# My guide\n');
    writeFileSync(join(dir, 'tutorials/my guide.zh.md'), '# Translation\n');
    writeFileSync(join(dir, 'README.md'), [
      '![image](assets/icon%20x.png)',
      '![version](assets/icon.png?v=1)',
      '[go](docs/PHILOSOPHY.md?lang=en&v=2#home)',
      '[guide](tutorials/my%20guide.md#my-guide)',
      '[remote](https://example.org/a%20b?q=1#top)',
    ].join('\n\n'));
    pinFixture(dir);
    const result = runSite(dir);
    expect(result.status, result.stderr).toBe(0);
    const page = readFileSync(join(dir, 'site/index.html'), 'utf8');
    expect(page).toContain('src="assets/icon%20x.png"');
    expect(page).toContain('src="assets/icon.png?v=1"');
    expect(page).toContain('href="PHILOSOPHY.html?lang=en&amp;v=2#home"');
    expect(page).toContain('href="tutorials/my%20guide.html#my-guide"');
    expect(page).toContain('href="https://example.org/a%20b?q=1#top"');
    expect(readFileSync(join(dir, 'site/assets/icon x.png'), 'utf8')).toBe('copied');
    const url = SITE.base + 'tutorials/my%20guide.html';
    expect(readFileSync(join(dir, 'site/tutorials/my guide.html'), 'utf8')).toContain(`rel="canonical" href="${url}"`);
    expect(readFileSync(join(dir, 'site/sitemap.xml'), 'utf8')).toContain(`<loc>${url}</loc>`);
  });
}, 30_000);

it.each(['assets%2Ficon.png', '%2e%2e/assets/icon.png'])('rejects encoded path syntax in %s', target => {
  withSiteFixture(dir => {
    writeFileSync(join(dir, 'README.md'), `![image](${target})\n`);
    pinFixture(dir);
    const result = runSite(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid local URL');
  });
}, 30_000);

it.each([
  ['30%off.png', '30%off.png'],
  ['30%off%20now.png', '30%off now.png'],
  ["can't%20go.png", "can't go.png"],
])('copies the local image %s after Pandoc rendering', (url, name) => {
  withSiteFixture(dir => {
    writeFileSync(join(dir, 'assets', name), 'image bytes');
    writeFileSync(join(dir, 'README.md'), `![image](assets/${url}?v=1&size=2#view)\n`);
    pinFixture(dir);
    const result = runSite(dir);
    expect(result.status, result.stderr).toBe(0);
    const page = readFileSync(join(dir, 'site/index.html'), 'utf8');
    expect(page).toContain(`src="assets/${encodeURIComponent(name)}?v=1&amp;size=2#view"`);
    expect(readFileSync(join(dir, 'site/assets', name), 'utf8')).toBe('image bytes');
  });
}, 30_000);

it('keeps withdrawn content outside custom output before the first inventory rename', () => {
  withSiteFixture(dir => {
    const dest = join(dir, 'custom');
    mkdirSync(dest);
    const manual = '.12345678-1234-1234-1234-123456789abc';
    writeFileSync(join(dest, manual), 'manual');
    writeFileSync(join(dir, 'snapshot'), 'saved');
    linkSync(join(dir, 'snapshot'), join(dest, 'index.html'));
    writeFileSync(join(dir, 'interrupt.mjs'), `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (to.endsWith('.json')) process.exit(41);
        rename(from, to);
      };
      syncBuiltinESMExports();
    `);
    const result = spawnSync(process.execPath, ['--import', './interrupt.mjs', 'scripts/build-site.mjs', 'custom'], {
      cwd: dir, encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(41);
    expect.soft(walk(dest).sort()).toEqual([manual, 'index.html']);
    expect(readFileSync(join(dest, 'index.html'), 'utf8')).toBe('saved');
    removeTutorial(dir);
    expect(runSite(dir, 'custom').status).toBe(0);
    expect(runSite(dir, 'fresh').status).toBe(0);
    expect(walk(dest).sort()).toEqual([...walk(join(dir, 'fresh')), manual].sort());
    expect(readFileSync(join(dest, manual), 'utf8')).toBe('manual');
    expect(readFileSync(join(dir, 'snapshot'), 'utf8')).toBe('saved');
  });
}, 30_000);
