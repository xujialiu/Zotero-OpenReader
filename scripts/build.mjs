import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import * as esbuild from 'esbuild';
import { buildDateString, buildTimeString } from './build-date.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const addonDir = join(root, 'addon');
const buildDir = join(root, 'build');
const bundlePath = join(addonDir, 'content', 'zotero-tts.js');

await esbuild.build({
  entryPoints: [join(root, 'src', 'index.ts')],
  outfile: bundlePath,
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  // Zotero injects these globals; don't let esbuild try to bundle them
  external: [],
  // The About section of the settings pane shows when this ran
  // (ui/about-rows.ts); nothing else can know it, the xpi carries no other
  // trace of when it was made
  define: { __BUILD_DATE__: JSON.stringify(buildDateString()), __BUILD_TIME__: JSON.stringify(buildTimeString()) },
  logLevel: 'warning',
});

// The EPUB worker includes the ZIP and XML libraries. Carry both licenses
// in the script so the notices also reach the installed plugin.
const notices = ['fflate', '@xmldom/xmldom'].map(name =>
  readFileSync(join(root, 'node_modules', name, 'LICENSE'), 'utf8')).join('\n');
await esbuild.build({
  entryPoints: [join(root, 'src', 'workers', 'epub-descriptions-worker.ts')],
  outfile: join(addonDir, 'content', 'epub-descriptions-worker.js'),
  banner: { js: '/*!\n' + notices + '\n*/' },
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  logLevel: 'warning',
});

// The replacement passes' worker (ADR 0024, read-aloud/replacement-runner.ts)
await esbuild.build({
  entryPoints: [join(root, 'src', 'workers', 'replacements-worker.ts')],
  outfile: join(addonDir, 'content', 'replacements-worker.js'),
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  logLevel: 'warning',
});

rmSync(buildDir, { recursive: true, force: true });
mkdirSync(buildDir, { recursive: true });

const zip = new AdmZip();
// Keep the XPI independent of local scratch files and of Git metadata.
// Include directory entries as before, with manifest.json at the archive root.
const runtimeFiles = [
  'manifest.json', 'bootstrap.js', 'prefs.js',
  'content/zotero-tts.js', 'content/replacements-worker.js', 'content/epub-descriptions-worker.js',
  'content/player.html', 'content/player.css', 'content/player.js', 'content/player-controls.js',
  'content/preferences.xhtml', 'content/preferences.css',
  'content/replacements.xhtml', 'content/replacements.css', 'content/replacement-row.xhtml',
  'content/icons/chevron.svg', 'content/icons/eye.svg', 'content/icons/eye-off.svg',
  'content/icons/favicon.png', 'content/icons/favicon@0.5x.png', 'content/icons/LICENSE.lucide',
  'locale/en-US/zotero-tts.ftl', 'locale/zh-CN/zotero-tts.ftl',
];
for (const name of runtimeFiles) {
  let folder = '';
  for (const dir of name.split('/').slice(0, -1)) {
    folder += dir + '/';
    if (!zip.getEntry(folder)) zip.addFile(folder, Buffer.alloc(0), '', statSync(join(addonDir, folder)));
  }
  zip.addLocalFile(join(addonDir, name), folder);
  // addLocalFile also accepts directories and empty files. Neither can supply a required resource.
  const entry = zip.getEntry(name);
  if (!entry || entry.isDirectory || entry.getData().length === 0) {
    throw new Error(`Expected a nonempty file for addon/${name}`);
  }
}
zip.writeZip(join(buildDir, 'Zotero-OpenReader.xpi'));

console.log('built build/Zotero-OpenReader.xpi');
