import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  VERSION_RE,
  compareVersions,
  pointUpdateJson,
  releaseLink,
  setVersionLine,
  stripPrerelease,
} from '../scripts/release-lib.mjs';

/**
 * The pure parts of scripts/release-prepare.mjs and scripts/release-point.mjs.
 *
 * A release rewrites three files by hand's worth of edits — the two version
 * lines and update.json's pointer — and the one thing that must hold is that
 * nothing else in those files moves: they are edited as text on the real
 * files here, and putting the old value back must give the old bytes.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const PLUGIN_ID = 'zotero-tts@xujialiu.top';

describe('a release version', () => {
  it('is a clean X.Y.Z, never a test build', () => {
    expect(VERSION_RE.test('1.10.15')).toBe(true);
    expect(VERSION_RE.test('1.10.15-beta3')).toBe(false);
    expect(VERSION_RE.test('v1.10.15')).toBe(false);
    expect(VERSION_RE.test('1.10')).toBe(false);
  });

  it('drops the -beta suffix a test build carries', () => {
    expect(stripPrerelease('1.10.15-beta3')).toBe('1.10.15');
    expect(stripPrerelease('1.10.15')).toBe('1.10.15');
  });

  it('orders numerically, the suffix ignored', () => {
    expect(compareVersions('1.10.15', '1.10.9')).toBe(1);
    expect(compareVersions('1.10.9', '1.10.15')).toBe(-1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
    expect(compareVersions('1.10.15-beta3', '1.10.15')).toBe(0);
    expect(compareVersions('1.10.15', '1.10.15')).toBe(0);
  });
});

describe('the version line', () => {
  it.each(['package.json', 'addon/manifest.json'])('is the only thing that moves in %s', (file) => {
    const before = read(file);
    const after = setVersionLine(before, '9.9.9');
    expect(JSON.parse(after).version).toBe('9.9.9');
    // Every other byte stays: the old value put back gives the old file.
    expect(setVersionLine(after, JSON.parse(before).version)).toBe(before);
    // And the rest of the JSON is the same document.
    expect({ ...JSON.parse(after), version: undefined }).toEqual({ ...JSON.parse(before), version: undefined });
  });

  it('is required', () => {
    expect(() => setVersionLine('{ "name": "x" }', '1.0.0')).toThrow('no "version" line');
  });
});

describe('update.json', () => {
  it('names the asset every installed copy downloads', () => {
    expect(releaseLink('1.10.14')).toBe(
      'https://github.com/xujialiu/Zotero-OpenReader/releases/download/v1.10.14/Zotero-OpenReader.xpi',
    );
  });

  it('publishes the new package bounds with the release that supports them', () => {
    const before = read('update.json').replace(/"strict_max_version": "[^"]+"/, '"strict_max_version": "10.*"');
    const bounds = { strict_min_version: '9.999', strict_max_version: '11.*' };
    const after = pointUpdateJson(before, '1.18.1', bounds);
    expect(JSON.parse(after).addons[PLUGIN_ID].updates[0].applications.zotero).toEqual(bounds);
    expect(JSON.parse(before).addons[PLUGIN_ID].updates[0].applications.zotero.strict_max_version).toBe('10.*');
  });

  it('leaves unrelated bytes untouched when pointing at a release', () => {
    // The live file may name a release published as zotero-tts.xpi, before
    // the asset took the plugin's name (#177): the round trip starts from it
    // pointed at a release, and the rest is compared with the live file.
    const live = read('update.json');
    const bounds = JSON.parse(live).addons[PLUGIN_ID].updates[0].applications.zotero;
    const before = pointUpdateJson(live, '1.0.0', bounds);
    const after = pointUpdateJson(before, '9.9.9', bounds);
    const entry = JSON.parse(after).addons[PLUGIN_ID].updates[0];
    expect(entry.version).toBe('9.9.9');
    expect(entry.update_link).toBe(releaseLink('9.9.9'));
    expect(pointUpdateJson(after, '1.0.0', bounds)).toBe(before);
    const rest = (text: string) => text.replace(/"version": "[^"]*"/, '').replace(/"update_link": "[^"]*"/, '');
    expect(rest(after)).toBe(rest(live));
  });

  it('refuses a file with more than one entry, or none', () => {
    const one = read('update.json');
    const bounds = JSON.parse(read('addon/manifest.json')).applications.zotero;
    const two = one.replace(/"update_link": "[^"]+",/, (line) => `${line}\n          ${line}`);
    expect(() => pointUpdateJson(two, '9.9.9', bounds)).toThrow('2 "update_link" values');
    expect(() => pointUpdateJson('{}', '9.9.9', bounds)).toThrow('0 "version" values');
  });
});

// Run the actual CLI with every shell command intercepted before the module loads.
// No Git repository, package installation, network or release is involved.
describe('release preparation', () => {
  const prepare = (scenario: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'openreader-prepare-'));
    try {
      for (const name of ['scripts', 'package.json', 'addon/manifest.json']) {
        cpSync(join(root, name), join(dir, name), { recursive: true });
      }
      symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
      writeFileSync(join(dir, 'commands.mjs'), `
        import childProcess from 'node:child_process';
        import { syncBuiltinESMExports } from 'node:module';
        import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
        import AdmZip from 'adm-zip';
        const scenario = process.env.SCENARIO;
        let built = false;
        childProcess.execSync = (cmd) => {
          if (cmd.startsWith('git status ')) {
            const edits = built ? [' M addon/manifest.json', ' M package-lock.json', ' M package.json'] : [];
            if (!built && scenario === 'dirty') edits.push(' M addon/content/player.css');
            if (built && scenario === 'tracked') edits.push(' M addon/content/player.css');
            if (built && scenario === 'untracked') edits.push('?? notes/new file.md');
            if (built && scenario === 'staged') edits[0] = 'M  addon/manifest.json';
            const delimiter = cmd.includes('-z') ? String.fromCharCode(0) : String.fromCharCode(10);
            return edits.map(edit => edit + delimiter).join('');
          }
          if (cmd.startsWith('git tag -l ')) return '';
          if (cmd === 'npm install --package-lock-only') {
            const { version } = JSON.parse(readFileSync('package.json'));
            writeFileSync('package-lock.json', JSON.stringify({ version, packages: { '': { version } } }));
          } else if (cmd === 'npm run build') {
            built = true;
            if (scenario === 'tracked') {
              mkdirSync('addon/content', { recursive: true });
              writeFileSync('addon/content/player.css', 'local edit');
            }
            if (scenario.endsWith('.json')) appendFileSync(scenario, ' ');
            const zip = new AdmZip();
            zip.addFile('manifest.json', readFileSync('addon/manifest.json'));
            mkdirSync('build');
            zip.writeZip('build/Zotero-OpenReader.xpi');
          } else if (cmd !== 'npm test -- --reporter=dot' && cmd !== 'npm run typecheck') {
            throw Error('Unexpected external command ' + cmd);
          }
        };
        syncBuiltinESMExports();
      `);
      const result = spawnSync(process.execPath, ['--import', './commands.mjs', 'scripts/release-prepare.mjs', '99.0.0'], {
        cwd: dir, encoding: 'utf8', env: { ...process.env, SCENARIO: scenario },
      });
      if (scenario === 'tracked') expect(readFileSync(join(dir, 'addon/content/player.css'), 'utf8')).toBe('local edit');
      return result;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it.each([
    ['dirty', 'player.css'], ['tracked', 'player.css'], ['untracked', 'new file.md'],
    ['staged', 'addon/manifest.json'], ['package.json', 'package.json'],
    ['addon/manifest.json', 'addon/manifest.json'], ['package-lock.json', 'package-lock.json'],
  ])('refuses unexpected changes (%s)', (scenario, file) => {
    const result = prepare(scenario);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain(file);
    expect(result.stdout).not.toContain('is ready');
  });

  it('accepts just the expected unstaged version edits', () => {
    const result = prepare('clean');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('99.0.0 is ready');
  });
});
