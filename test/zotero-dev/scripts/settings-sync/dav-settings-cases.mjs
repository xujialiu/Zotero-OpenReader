import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// A disposable authenticated WebDAV fixture. Credentials are generated per
// process and written only to a mode-0600 file in the OS temp directory; the
// file is deleted on shutdown. No request headers or file bodies are logged.
const credentialTag = randomBytes(8).toString('hex');
const USER = randomBytes(8).toString('hex');
const PASSWORD = randomBytes(24).toString('hex');
const credentialsFile = path.join(os.tmpdir(), `ztts-dav-credentials-${process.pid}-${credentialTag}.json`);
await writeFile(credentialsFile, JSON.stringify({ username: USER, password: PASSWORD }), { mode: 0o600 });
const AUTH = 'Basic ' + Buffer.from(`${USER}:${PASSWORD}`).toString('base64');
const files = new Map();
const requests = [];
const nextGets = new Map();
const heldGets = new Map();
let requestNumber = 0;
const iso = () => new Date().toUTCString();
const encodedPath = (name) => '/dav/' + encodeURIComponent(name);
const validName = (name) => typeof name === 'string' && name.length > 0 && !name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..';

function summarize(name, body) {
  let parsed = null;
  try { parsed = JSON.parse(body); } catch {}
  const settings = parsed?.settings ?? {};
  const docEntries = Object.entries(settings).filter(([key]) => key.startsWith('documentReplacements.user/'));
  let rows = 0;
  for (const [, raw] of docEntries) {
    try { rows += JSON.parse(raw)?.rows?.length ?? 0; } catch {}
  }
  return { name, bytes: Buffer.byteLength(body), documentRowKeys: docEntries.length, documentRows: rows };
}

function multistatus(depth) {
  const entries = [
    '<d:response><d:href>/dav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getlastmodified>' + iso() + '</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>',
  ];
  if (depth === '1') {
    for (const [name] of files) entries.push(
      '<d:response><d:href>' + encodedPath(name) + '</d:href><d:propstat><d:prop><d:resourcetype/><d:getlastmodified>' + iso() + '</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>',
    );
  }
  return '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">' + entries.join('') + '</d:multistatus>';
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function recordRequest(method, name, extra = {}) {
  const record = { id: `r${++requestNumber}`, method, name, startedAt: Date.now(), ...extra };
  requests.push(record);
  return record;
}

function releaseHeld(id) {
  const held = heldGets.get(id);
  if (!held) return false;
  heldGets.delete(id);
  const { res, record, body } = held;
  record.completedAt = Date.now();
  record.ms = record.completedAt - record.startedAt;
  if (res.destroyed || res.writableEnded) {
    record.status = 'client-closed';
    return true;
  }
  if (body === null) {
    record.status = 404;
    res.writeHead(404, { 'content-length': '0' });
    res.end();
  } else {
    record.status = 200;
    record.bytes = Buffer.byteLength(body);
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
    res.end(body);
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');

  // Loopback-only controls. The stats response contains request metadata and
  // file sizes, never file contents, credentials, or authorization headers.
  if (req.method === 'GET' && url.pathname === '/__stats') {
    json(res, 200, {
      requests,
      fileCount: files.size,
      files: [...files.entries()].map(([name, body]) => summarize(name, body)),
      pendingGets: [...heldGets.keys()],
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__admin/stage') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { json(res, 400, { error: 'invalid-json' }); return; }
    if (!validName(body.name) || typeof body.text !== 'string') { json(res, 400, { error: 'invalid-stage' }); return; }
    files.set(body.name, body.text);
    json(res, 200, { staged: true, bytes: Buffer.byteLength(body.text) });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__admin/control') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { json(res, 400, { error: 'invalid-json' }); return; }
    if (!validName(body.name) || !['answer', 'hold', 'fail'].includes(body.mode)) { json(res, 400, { error: 'invalid-control' }); return; }
    if (body.mode === 'answer') nextGets.delete(body.name);
    else {
      const mode = body.mode === 'hold'
        ? { mode: 'hold' }
        : { mode: 'fail', status: Number.isInteger(body.status) && body.status >= 400 && body.status <= 599 ? body.status : 503 };
      const queue = nextGets.get(body.name) ?? [];
      queue.push(mode);
      nextGets.set(body.name, queue);
    }
    json(res, 200, { controlled: true, queued: nextGets.get(body.name)?.length ?? 0 });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__admin/release') {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { json(res, 400, { error: 'invalid-json' }); return; }
    const ids = body.all === true ? [...heldGets.keys()] : [String(body.id ?? '')];
    const released = ids.filter((id) => releaseHeld(id));
    json(res, 200, { released });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/__admin/clear') {
    for (const id of [...heldGets.keys()]) releaseHeld(id);
    files.clear();
    nextGets.clear();
    json(res, 200, { fileCount: files.size, pendingGets: heldGets.size });
    return;
  }

  if (!url.pathname.startsWith('/dav/')) {
    json(res, 404, { error: 'not-found' });
    return;
  }

  const name = url.pathname === '/dav/' ? '' : decodeURIComponent(url.pathname.slice('/dav/'.length));
  const record = recordRequest(req.method, name || '/', { depth: req.headers.depth ?? '' });
  if (req.headers.authorization !== AUTH) {
    record.status = 401;
    record.completedAt = Date.now();
    record.ms = record.completedAt - record.startedAt;
    res.writeHead(401, { 'www-authenticate': 'Basic realm="OpenReader test fixture"', 'content-length': '0' });
    res.end();
    return;
  }

  if (req.method === 'PROPFIND' && url.pathname === '/dav/') {
    const xml = multistatus(req.headers.depth ?? '0');
    record.status = 207;
    record.completedAt = Date.now();
    record.ms = record.completedAt - record.startedAt;
    res.writeHead(207, { 'content-type': 'application/xml; charset=utf-8', 'content-length': Buffer.byteLength(xml) });
    res.end(xml);
    return;
  }

  if (!validName(name)) {
    record.status = 404;
    record.completedAt = Date.now();
    res.writeHead(404, { 'content-length': '0' });
    res.end();
    return;
  }

  if (req.method === 'PUT') {
    const body = await readBody(req);
    const existed = files.has(name);
    files.set(name, body);
    record.status = existed ? 204 : 201;
    record.bytes = Buffer.byteLength(body);
    record.completedAt = Date.now();
    record.ms = record.completedAt - record.startedAt;
    res.writeHead(record.status, { 'content-length': '0' });
    res.end();
    return;
  }

  if (req.method === 'GET') {
    const queue = nextGets.get(name) ?? [];
    const control = queue.shift();
    if (queue.length) nextGets.set(name, queue); else nextGets.delete(name);
    if (control?.mode === 'hold') {
      record.status = 'held';
      record.holdId = record.id;
      heldGets.set(record.id, { res, record, body: files.has(name) ? files.get(name) : null });
      res.on('close', () => { if (heldGets.has(record.id)) record.clientClosed = true; });
      return;
    }
    if (control?.mode === 'fail') {
      record.status = control.status;
      record.completedAt = Date.now();
      record.ms = record.completedAt - record.startedAt;
      res.writeHead(control.status, { 'content-length': '0' });
      res.end();
      return;
    }
    if (!files.has(name)) {
      record.status = 404;
      record.completedAt = Date.now();
      record.ms = record.completedAt - record.startedAt;
      res.writeHead(404, { 'content-length': '0' });
      res.end();
      return;
    }
    const body = files.get(name);
    record.status = 200;
    record.bytes = Buffer.byteLength(body);
    record.completedAt = Date.now();
    record.ms = record.completedAt - record.startedAt;
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
    res.end(body);
    return;
  }

  if (req.method === 'DELETE') {
    files.delete(name);
    record.status = 204;
    record.completedAt = Date.now();
    res.writeHead(204, { 'content-length': '0' });
    res.end();
    return;
  }

  record.status = 405;
  record.completedAt = Date.now();
  res.writeHead(405, { 'content-length': '0' });
  res.end();
});

server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port, pid: process.pid, credentialsFile }) + '\n');
});
const stop = () => server.close(async () => {
  await unlink(credentialsFile).catch(() => {});
  process.exit(0);
});
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
