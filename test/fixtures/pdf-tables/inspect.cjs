// Node 22: node inspect.cjs <Zotero 10.0.11 omni.ja> <generated PDF>
// Read the installed worker and pack reader without starting Zotero.
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { inflateRawSync } = require('node:zlib');
const AdmZip = require('adm-zip');

const [, , archive, pdf] = process.argv;
const zip = new AdmZip(archive);
const assets = 'resource/document-worker/';

function loadBundle(name) {
  const module = { exports: {} };
  const source = zip.readAsText(assets + name);
  new Function('module', 'exports', source)(module, module.exports);
  return module.exports;
}

async function inspect() {
  // PDF.js initializes browser display constants even for text extraction.
  globalThis.self = globalThis;
  globalThis.DOMMatrix = class {};
  globalThis.PDFJSDev = { test: () => false, eval: () => null };
  globalThis.location = { href: 'https://example.invalid/worker.js' };
  const { getStructuredDocumentText } = loadBundle('worker.js');
  const { openStructuredDocumentTextPack } = loadBundle('structured-document-text.js');
  const input = new Uint8Array(readFileSync(pdf));
  const { buf } = await getStructuredDocumentText(input.buffer, {
    contentType: 'application/pdf',
    sourceHash: createHash('md5').update(input).digest('hex'),
    dataProvider: async name => {
      const dir = (name.startsWith('standard_fonts/') || name.startsWith('cmaps/')) ? 'resource/reader/pdf/web/' : assets;
      const data = zip.readFile(dir + name);
      if (!data) throw Error('Missing Zotero resource ' + name);
      return new Uint8Array(data);
    },
  });
  const pack = await openStructuredDocumentTextPack(buf, { inflate: inflateRawSync });
  const structure = await pack.materialize();
  process.stdout.write(JSON.stringify(structure) + '\n');
}
inspect().catch(error => { console.error(error); process.exitCode = 1; });
