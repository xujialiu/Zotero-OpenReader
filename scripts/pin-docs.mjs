// Record which English revision each Chinese page follows: `npm run docs:pin`.
// Every `X.zh.md` opens with `<!-- translated-from: X.md sha256:… -->`, and
// test/docs-translation.test.ts fails when that hash has moved — so a Chinese
// page can never quietly fall behind an English edit (issue #29). Run this
// after the translation is brought up to date, never before.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';

const SUFFIX = '.zh.md';
const MARKER = /^<!-- translated-from: \S+ sha256:[0-9a-f]{12} -->\r?\n?/;

function pin(source) {
  // Hashed after CRLF → LF: a checkout with core.autocrlf pins the same
  // revision as one without (test/docs-translation.test.ts hashes the same way).
  const text = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

const pairs = new Map();
for (const dir of ['.', 'docs', 'tutorials']) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(SUFFIX)) continue;
    if (dir === '.' && entry.name !== 'README.zh.md') continue;
    const source = join(dir, entry.name.slice(0, -SUFFIX.length) + '.md');
    pairs.set(source, join(dir, entry.name));
  }
}

// Read the whole selection first so a missing page cannot partially refresh it.
const args = process.argv.slice(2);
const selected = args.length ? new Set(args) : pairs.keys();
const writes = [];
for (const page of selected) {
  const source = page.replace(/^\.[\\/]/, '').replaceAll(/[\\/]/g, sep);
  const translated = pairs.get(source);
  if (!translated) throw new Error('Missing translation or unknown English page: ' + page);
  const original = readFileSync(translated, 'utf8');
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const line = `<!-- translated-from: ${basename(source)} sha256:${pin(source)} -->${eol}`;
  writes.push({ translated, source, text: line + original.replace(MARKER, '') });
}
for (const { translated, source, text } of writes) {
  writeFileSync(translated, text, 'utf8');
  console.log(`${translated} → ${source}`);
}
