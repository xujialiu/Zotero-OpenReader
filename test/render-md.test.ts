import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir: string;
const read = (file: string) => readFileSync(join(dir, file), 'utf8');

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'openreader preview-')));
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
  cpSync(join(root, 'assets/icon.png'), join(dir, 'assets/icon.png'));
  mkdirSync(join(dir, 'tutorials'));
  writeFileSync(join(dir, 'README.md'), 'First revision\n');
  writeFileSync(join(dir, 'README.zh.md'), 'Second language\n');
  writeFileSync(join(dir, 'AGENTS.md'), 'Entry point\n');
  writeFileSync(join(dir, 'tutorials/setup.md'), '[Home](../README.md)\n\n![Icon](../assets/icon.png)\n');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

it('refreshes the same linked preview with absolute and relative inputs', () => {
  run(dir, 'scripts/render-md.mjs', 'README.md', 'README.zh.md');
  writeFileSync(join(dir, 'README.md'), 'Updated [language](README.zh.md)\n');
  run(dir, 'scripts/render-md.mjs', join(dir, 'README.md'), join(dir, 'AGENTS.md'));
  expect(read('.docs/README.html')).toContain('Updated <a href="README.zh.html">');
  expect(read('.docs/README.zh.html')).toContain('Second language');
  expect(read('.docs/AGENTS.html')).toContain('Entry point');
  expect(readdirSync(join(dir, '.docs')).sort()).toEqual(['AGENTS.html', 'README.html', 'README.zh.html']);
});

it('resolves nested inputs from the invocation directory and links from the mirrored preview', () => {
  const sub = join(dir, 'tutorials');
  const paths = run(sub, '../scripts/render-md.mjs', 'setup.md', join(dir, 'README.md')).trim().split(/\r?\n/);
  expect(paths.map(file => resolve(sub, file))).toEqual([
    join(dir, '.docs/tutorials/setup.html'), join(dir, '.docs/README.html'),
  ]);
  const output = join(dir, '.docs/tutorials');
  const page = read('.docs/tutorials/setup.html');
  expect(page).toContain('href="../README.html"');
  expect(existsSync(resolve(output, '../README.html'))).toBe(true);
  expect(page).toContain('src="../../assets/icon.png"');
  expect(existsSync(resolve(output, '../../assets/icon.png'))).toBe(true);
  expect(existsSync(join(sub, '.docs'))).toBe(false);
});

it.each(['scripts', 'linked scripts'])('runs both documentation commands through %s', entry => {
  const scripts = join(dir, entry);
  if (entry !== 'scripts') symlinkSync(join(dir, 'scripts'), scripts, 'junction');
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, 'docs/PHILOSOPHY.md'), '# About\n');
  writeFileSync(join(dir, 'docs/PHILOSOPHY.zh.md'), '# About translation\n');
  writeFileSync(join(dir, 'tutorials/setup.zh.md'), '# Setup translation\n');
  run(dir, 'scripts/pin-docs.mjs');
  run(dir, join(scripts, 'render-md.mjs'), 'README.md');
  run(dir, join(scripts, 'build-site.mjs'), 'output');
  expect(existsSync(join(dir, '.docs/README.html'))).toBe(true);
  expect(existsSync(join(dir, 'output/index.html'))).toBe(true);
  expect(read('output/tutorials/setup.html')).toContain('../assets/icon.png');
  expect(read('output/sitemap.xml')).toContain('tutorials/setup.html');
}, 30_000);

it('keeps imports side-effect free with no entry point or a synthetic one', () => {
  for (const script of ['render-md', 'build-site']) {
    for (const entry of ['', 'missing.mjs']) {
      run(dir, '--input-type=module', '-e', `
        process.argv[1] = ${JSON.stringify(entry)};
        await import('./scripts/${script}.mjs');
      `);
    }
  }
  expect(existsSync(join(dir, '.docs'))).toBe(false);
  expect(existsSync(join(dir, 'site'))).toBe(false);
});
