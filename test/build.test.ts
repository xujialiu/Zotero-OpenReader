import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import { buildDateString } from '../scripts/build-date.mjs';
import { pointUpdateJson } from '../scripts/release-lib.mjs';
import { acceptsPlugin } from './zotero-version';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const xpi = join(root, 'build', 'Zotero-OpenReader.xpi');

describe('build', () => {
  it('produces an xpi containing the manifest, bootstrap and bundle', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    expect(existsSync(xpi)).toBe(true);

    const names = new AdmZip(xpi).getEntries().map((e) => e.entryName);
    expect(names).toContain('manifest.json');
    expect(names).toContain('bootstrap.js');
    expect(names).toContain('content/zotero-tts.js');
    expect(names).toContain('content/replacements-worker.js');
    expect(names).toContain('content/epub-descriptions-worker.js');
  });

  it('ships only the runtime files and refuses missing, empty or directory inputs', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'openreader-build-'));
    try {
      const addon = join(fixture, 'addon');
      const files = [
        'bootstrap.js', 'manifest.json', 'prefs.js',
        'content/player.html', 'content/player.js', 'content/player-controls.js', 'content/player.css',
        'content/preferences.xhtml', 'content/preferences.css',
        'content/replacement-row.xhtml', 'content/replacements.xhtml', 'content/replacements.css',
        'content/icons/LICENSE.lucide', 'content/icons/chevron.svg', 'content/icons/eye.svg',
        'content/icons/eye-off.svg', 'content/icons/favicon.png', 'content/icons/favicon@0.5x.png',
        'locale/en-US/zotero-tts.ftl', 'locale/zh-CN/zotero-tts.ftl',
      ];
      for (const file of files) cpSync(join(root, 'addon', file), join(addon, file));
      for (const name of ['src', 'scripts', 'tsconfig.json', 'package.json']) {
        cpSync(join(root, name), join(fixture, name), { recursive: true });
      }
      symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'), 'junction');
      const run = () => execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: fixture, stdio: 'pipe' });
      const archive = join(fixture, 'build', 'Zotero-OpenReader.xpi');
      const build = () => {
        run();
        const zip = new AdmZip(archive);
        const names = zip.getEntries().filter(e => !e.isDirectory).map(e => e.entryName).sort();
        expect(names).toEqual([...files, 'content/zotero-tts.js', 'content/replacements-worker.js', 'content/epub-descriptions-worker.js'].sort());
        for (const name of names) {
          expect(zip.readFile(name)?.equals(readFileSync(join(addon, name))), name).toBe(true);
        }
      };
      build();
      for (const name of ['.DS_Store', 'content/.tmp/probe.txt', '.secrets/local-note.txt', 'content/draft.js']) {
        mkdirSync(dirname(join(addon, name)), { recursive: true });
        writeFileSync(join(addon, name), 'local only');
      }
      build();

      const expectFailure = (resource: RegExp) => {
        expect.soft(run).toThrow(resource);
        expect.soft(existsSync(archive)).toBe(false);
      };
      writeFileSync(join(addon, 'bootstrap.js'), '');
      expectFailure(/bootstrap\.js/);
      cpSync(join(root, 'addon/bootstrap.js'), join(addon, 'bootstrap.js'));

      const player = join(addon, 'content/player.html');
      rmSync(player);
      expectFailure(/player\.html/);
      mkdirSync(player);
      expectFailure(/player\.html/);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 30_000);

  it('declares the plugin id', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const entry = new AdmZip(xpi).getEntry('manifest.json');
    const manifest = JSON.parse(entry!.getData().toString('utf8'));
    expect(manifest.applications.zotero.id).toBe('zotero-tts@xujialiu.top');
    expect(manifest.name).toBe('OpenReader');
    expect(manifest.applications.zotero.update_url).toBe(
      'https://raw.githubusercontent.com/xujialiu/Zotero-OpenReader/main/update.json',
    );
  });

  // The version bounds are run through Mozilla's comparator, which ranks a
  // trailing non-numeric part *below* nothing ("1.0pre" < "1.0"). A minimum of
  // "10.0" therefore locked out every Zotero 10.0 built from source, whose
  // version is "10.0.SOURCE.<hash>" (issue #8). Both the shipped manifest and
  // the next release's update entry must accept them.
  it.each([
    ['10.0', 'a Zotero 10.0 release'],
    ['10.0.4', 'a later Zotero 10 release'],
    ['10.0.2-beta.1+33297dd19', 'a Zotero 10 beta'],
    ['10.0.SOURCE.22f08d1ce', 'a Zotero 10.0 built from source'],
    ['11.0', 'Zotero 11'],
    ['11.0.1', 'a later Zotero 11 release'],
  ])('is installable on %s (%s)', (version) => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const entry = new AdmZip(xpi).getEntry('manifest.json');
    const { zotero } = JSON.parse(entry!.getData().toString('utf8')).applications;
    expect(acceptsPlugin(version, zotero)).toBe(true);

    const update = JSON.parse(pointUpdateJson(readFileSync(join(root, 'update.json'), 'utf8'), '9.9.9', zotero));
    const { applications } = update.addons['zotero-tts@xujialiu.top'].updates[0];
    expect(acceptsPlugin(version, applications.zotero)).toBe(true);
  });

  it.each([
    ['7.0.9', 'Zotero 7'],
    ['9.0', 'Zotero 9'],
    ['12.0', 'Zotero 12'],
  ])('is not installable on %s (%s)', (version) => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const entry = new AdmZip(xpi).getEntry('manifest.json');
    const { zotero } = JSON.parse(entry!.getData().toString('utf8')).applications;
    expect(acceptsPlugin(version, zotero)).toBe(false);
  });

  // Zotero 10's Extension.sys.mjs (parseManifest) hard-rejects any extension
  // whose applications.zotero lacks id, update_url, or strict_max_version —
  // the install dialog then shows only "may be incompatible", with no detail.
  // These three are therefore install-blocking, not cosmetic.
  it('carries every field Zotero 10 refuses to install without', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const entry = new AdmZip(xpi).getEntry('manifest.json');
    const { zotero } = JSON.parse(entry!.getData().toString('utf8')).applications;
    expect(typeof zotero.id).toBe('string');
    expect(zotero.update_url).toMatch(/^https:\/\//);
    expect(zotero.strict_max_version).toMatch(/^\d+\.\*$/);
  });

  it('packages every runtime file the plugin loads by path', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const names = new AdmZip(xpi).getEntries().map((e) => e.entryName);
    // prefs.js supplies every default; the pane markup is loaded by
    // registerPrefsPane. Dropping either breaks the pane or all defaults.
    expect(names).toContain('prefs.js');
    expect(names).toContain('content/preferences.xhtml');
    // The ? icons' style, registered with the pane (registerPrefsPane)
    expect(names).toContain('content/preferences.css');
  });

  // Zotero registers a plugin's Fluent files from `locale/<locale>/` in the
  // xpi itself (xpcom/plugins.js registerLocales), and the pane's every
  // string is in them: an xpi without them is a pane of blank labels (issue #30)
  it('packages the Fluent file of every locale', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const names = new AdmZip(xpi).getEntries().map((e) => e.entryName);
    expect(names).toContain('locale/en-US/zotero-tts.ftl');
    expect(names).toContain('locale/zh-CN/zotero-tts.ftl');
  });

  // Tools → Plugins and the settings sidebar draw the plugin's icon from the
  // manifest's `icons` (preferencePanes.js falls back to
  // Zotero.Plugins.getIconURI when a pane registers no image): a path listed
  // there that the xpi does not carry is an empty slot, silently (issue #60).
  it('packages every icon the manifest names, each a PNG of its listed size', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const zip = new AdmZip(xpi);
    const { icons } = JSON.parse(zip.getEntry('manifest.json')!.getData().toString('utf8'));
    expect(Object.keys(icons ?? {}).sort()).toEqual(['48', '96']);
    for (const [size, path] of Object.entries(icons as Record<string, string>)) {
      const entry = zip.getEntry(path);
      expect(entry).not.toBeNull();
      const png = entry!.getData();
      // The PNG signature, then IHDR: width and height, big-endian, at bytes 16 and 20
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(size), Number(size)]);
    }
  });

  // The date and the time the pane's About section shows exist nowhere
  // else: esbuild's `define` is what puts them into the bundle, and a define
  // that stops being applied would leave the identifier standing and the row
  // short. The clock is matched by shape, not by value: the assertion runs
  // after the build, and a minute may have turned over in between.
  it('bakes the build date and time into the bundle', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const bundle = new AdmZip(xpi).getEntry('content/zotero-tts.js')!.getData().toString('utf8');
    expect(bundle).not.toContain('__BUILD_DATE__');
    expect(bundle).not.toContain('__BUILD_TIME__');
    expect(bundle).toContain(`"${buildDateString()}"`);
    expect(bundle).toMatch(/BUILD_TIME = [^;]*"([01]\d|2[0-3]):[0-5]\d:[0-5]\d UTC[+-]\d{1,2}(:[0-5]\d)?"/);
  });

  // Zotero runs a pane's `scripts` before it inserts the pane's markup, so
  // initialization that touches elements must run from the root element's
  // onload (dispatched after insertion). A pane script once did this job and
  // silently found nothing; never bring it back.
  it('initializes the preferences pane from its root onload, not from a pane script', () => {
    execFileSync('node', ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
    const zip = new AdmZip(xpi);
    const markup = zip.getEntry('content/preferences.xhtml')!.getData().toString('utf8');
    expect(markup).toMatch(/<vbox[^>]*\sonload="Zotero\.ZoteroTTS\.prefsPane\.onPaneLoad\(document\)"/);
    expect(zip.getEntries().map((e) => e.entryName)).not.toContain('content/preferences-shim.js');
  });
});
