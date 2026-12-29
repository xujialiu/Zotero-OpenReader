// Shared by the documentation tests and the Pages build, which runs without
// installed npm dependencies. Developer documents in subfolders stay private.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const suffix = '.zh.md';
export const marker = /^<!-- translated-from: ([^\r\n]+) sha256:([0-9a-f]{12}) -->(?:\r?\n|$)/;

function revisionError(root, source, translated) {
  const first = readFileSync(join(root, translated), 'utf8').split(/\r?\n/, 1)[0];
  const pin = marker.exec(first);
  if (!pin) return translated + ' must open with a translated-from marker for ' + source;
  if (pin[1] !== basename(source)) return translated + ' names the wrong source, expected ' + source;
  const text = readFileSync(join(root, source), 'utf8').replace(/\r\n/g, '\n');
  const digest = createHash('sha256').update(text).digest('hex').slice(0, 12);
  if (pin[2] !== digest) return translated + ' follows an older ' + source + '. Update the translation, then pin ' + source;
}

export function checkTranslations(root) {
  const sources = new Set(['README.md']);
  const translations = [];
  for (const dir of ['.', 'docs', 'tutorials']) {
    for (const name of readdirSync(join(root, dir)).sort()) {
      if (name.endsWith(suffix)) translations.push(join(dir, name));
      else if (dir !== '.' && name.endsWith('.md')) sources.add(join(dir, name));
    }
  }
  const pairs = Array.from(sources, source => {
    const translated = source.slice(0, -3) + suffix;
    const missing = !existsSync(join(root, translated));
    const error = missing ? 'Missing ' + translated + ' for ' + source : revisionError(root, source, translated);
    return { source, translated, missing, error };
  });
  const orphans = translations.filter(file => !sources.has(file.slice(0, -suffix.length) + '.md'));
  return { pairs, orphans };
}
