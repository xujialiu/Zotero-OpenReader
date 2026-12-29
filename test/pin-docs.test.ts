import { checkTranslations } from '../scripts/check-translations.mjs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/pin-docs.mjs', import.meta.url));
let dir: string;
const read = (file: string) => readFileSync(join(dir, file), 'utf8');
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' });
const hash = createHash('sha256').update('New step\n').digest('hex').slice(0, 12);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'openreader-pins-'));
  mkdirSync(join(dir, 'docs'));
  mkdirSync(join(dir, 'tutorials'));
  writeFileSync(join(dir, 'README.md'), 'New step\r\n');
  writeFileSync(join(dir, 'README.zh.md'), 'Updated\r\n');
  writeFileSync(join(dir, 'tutorials/setup.md'), 'New step\n');
  writeFileSync(join(dir, 'tutorials/setup.zh.md'), '<!-- translated-from: setup.md sha256:abcdef123456 -->\nEarlier\n');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('pins only named pairs and leaves the stale tutorial detectable', () => {
  const before = read('tutorials/setup.zh.md');
  const result = run('README.md');
  expect(result.status, result.stderr).toBe(0);
  expect(read('README.zh.md')).toBe(`<!-- translated-from: README.md sha256:${hash} -->\r\nUpdated\r\n`);
  expect(read('tutorials/setup.zh.md')).toBe(before);
  expect(read('tutorials/setup.zh.md')).not.toContain(hash);
});

it.each(['tutorials/missing.md', 'docs/adr/private.md', '../README.md'])('validates %s before pinning anything', file => {
  if (file === 'tutorials/missing.md') writeFileSync(join(dir, file), 'Pending');
  const result = run('README.md', file);
  expect(result.status).not.toBe(0);
  expect(read('README.zh.md')).toBe('Updated\r\n');
});

it('still supports a full refresh with mixed page line endings', () => {
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(read('README.zh.md')).toContain(`sha256:${hash} -->\r\nUpdated\r\n`);
  expect(read('tutorials/setup.zh.md')).toBe(`<!-- translated-from: setup.md sha256:${hash} -->\nEarlier\n`);
});

it('pins a tutorial with spaces exactly once and detects later edits', () => {
  const source = join('tutorials', 'my guide.md');
  const translated = join('tutorials', 'my guide.zh.md');
  writeFileSync(join(dir, source), 'New step\n');
  writeFileSync(join(dir, translated), 'Updated\r\n');
  const check = () => checkTranslations(dir).pairs.find(pair => pair.source === source)?.error;
  for (let i = 0; i < 2; i++) {
    const result = run(source);
    expect(result.status, result.stderr).toBe(0);
    expect(read(translated)).toBe(`<!-- translated-from: my guide.md sha256:${hash} -->\r\nUpdated\r\n`);
    expect(check()).toBeUndefined();
  }
  writeFileSync(join(dir, source), 'Changed\n');
  expect(check()).toContain('follows an older');
});
